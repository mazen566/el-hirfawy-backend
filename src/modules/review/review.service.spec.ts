import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingStatus, UserRole } from '../../common/index.js';
import { ReviewService } from './review.service.js';

describe('ReviewService', () => {
  let service: ReviewService;
  let reviewRepository: any;
  let bookingRepository: any;
  let connection: any;
  let session: any;

  const customerObjectId = new Types.ObjectId();
  const providerObjectId = new Types.ObjectId();
  const customerId = customerObjectId.toString();
  const providerId = providerObjectId.toString();
  const otherUserId = new Types.ObjectId().toString();
  const bookingObjectId = new Types.ObjectId();
  const bookingId = bookingObjectId.toString();
  const reviewObjectId = new Types.ObjectId();
  const reviewId = reviewObjectId.toString();

  const makeBooking = (overrides = {}) => ({
    _id: bookingObjectId,
    customerId: customerObjectId,
    providerId: providerObjectId,
    status: BookingStatus.COMPLETED,
    ...overrides,
  });

  const makeReview = (overrides = {}) => ({
    _id: reviewObjectId,
    booking: bookingObjectId,
    customer: customerObjectId,
    provider: providerObjectId,
    rating: 4,
    comment: 'good',
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  });

  const customer = { id: customerId, role: UserRole.CUSTOMER };
  const admin = { id: otherUserId, role: UserRole.ADMIN };
  const stranger = { id: otherUserId, role: UserRole.CUSTOMER };
  const provider = { id: providerId, role: UserRole.PROVIDER };

  beforeEach(() => {
    vi.clearAllMocks();

    session = {};

    connection = {
      startSession: vi.fn().mockResolvedValue({
        withTransaction: vi.fn(async (cb: () => Promise<void>) => cb()),
        endSession: vi.fn().mockResolvedValue(undefined),
        __marker: session,
      }),
    };

    reviewRepository = {
      findById: vi.fn().mockResolvedValue(makeReview()),
      createInSession: vi
        .fn()
        .mockImplementation(async (data: object) => makeReview(data)),
      updateByIdInSession: vi
        .fn()
        .mockImplementation(async (_id: string, changes: object) =>
          makeReview(changes),
        ),
      deleteByIdInSession: vi.fn().mockResolvedValue(makeReview()),
      getProviderStats: vi.fn().mockResolvedValue({ avg: 4, count: 2 }),
      applyProviderStats: vi.fn().mockResolvedValue(true),
      providerExists: vi.fn().mockResolvedValue(true),
      findPaginated: vi.fn().mockResolvedValue([]),
      countAll: vi.fn().mockResolvedValue(0),
    };

    bookingRepository = {
      findById: vi.fn().mockResolvedValue(makeBooking()),
    };

    service = new ReviewService(reviewRepository, bookingRepository, connection);
  });

  const getSession = async () =>
    (await connection.startSession.mock.results[0].value) as {
      endSession: ReturnType<typeof vi.fn>;
      withTransaction: ReturnType<typeof vi.fn>;
    };

  // ========================== create ==========================

  describe('create', () => {
    const dto = { bookingId, rating: 5, comment: 'great' };

    it('creates a review and updates provider stats in the same session', async () => {
      const result = await service.create(customerId, dto);
      const s = await getSession();

      expect(bookingRepository.findById).toHaveBeenCalledWith(bookingId);
      expect(reviewRepository.createInSession).toHaveBeenCalledWith(
        {
          booking: bookingObjectId,
          customer: customerObjectId,
          provider: providerObjectId,
          rating: 5,
          comment: 'great',
        },
        s,
      );
      expect(reviewRepository.getProviderStats).toHaveBeenCalledWith(
        providerObjectId,
        s,
      );
      expect(reviewRepository.applyProviderStats).toHaveBeenCalledWith(
        providerObjectId,
        { avg: 4, count: 2 },
        s,
      );
      expect(s.endSession).toHaveBeenCalledTimes(1);
      expect(result.rating).toBe(5);
    });

    it('takes customer and provider from the booking, not the body', async () => {
      await service.create(customerId, {
        ...dto,
        providerId: new Types.ObjectId().toString(),
      } as never);

      const data = reviewRepository.createInSession.mock.calls[0][0];
      expect(data.provider).toBe(providerObjectId);
      expect(data.customer).toBe(customerObjectId);
    });

    it('rejects a non-existing booking', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(service.create(customerId, dto)).rejects.toThrow(
        NotFoundException,
      );
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('rejects a booking that belongs to another customer', async () => {
      await expect(service.create(otherUserId, dto)).rejects.toThrow(
        ForbiddenException,
      );
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it.each([
      BookingStatus.CONFIRMED,
      BookingStatus.IN_PROGRESS,
    ])('rejects a booking with status %s (409)', async (status) => {
      bookingRepository.findById.mockResolvedValue(makeBooking({ status }));

      await expect(service.create(customerId, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(reviewRepository.createInSession).not.toHaveBeenCalled();
    });

    it('rejects invalid ids before touching the database', async () => {
      await expect(
        service.create(customerId, { ...dto, bookingId: 'bad' }),
      ).rejects.toThrow(BadRequestException);
      await expect(service.create('bad', dto)).rejects.toThrow(
        BadRequestException,
      );
      expect(bookingRepository.findById).not.toHaveBeenCalled();
    });

    it('turns a duplicate booking error into 409 and does not touch stats', async () => {
      reviewRepository.createInSession.mockRejectedValue({
        code: 11000,
        keyPattern: { booking: 1 },
      });

      await expect(service.create(customerId, dto)).rejects.toThrow(
        ConflictException,
      );
      expect(reviewRepository.applyProviderStats).not.toHaveBeenCalled();
      expect((await getSession()).endSession).toHaveBeenCalledTimes(1);
    });

    it('does not mask duplicate errors from other indexes', async () => {
      const error = { code: 11000, keyPattern: { somethingElse: 1 } };
      reviewRepository.createInSession.mockRejectedValue(error);

      await expect(service.create(customerId, dto)).rejects.toBe(error);
    });

    it('fails (and aborts) when the provider no longer exists', async () => {
      reviewRepository.applyProviderStats.mockResolvedValue(false);

      await expect(service.create(customerId, dto)).rejects.toThrow(
        NotFoundException,
      );
      expect((await getSession()).endSession).toHaveBeenCalledTimes(1);
    });

    it('propagates stats failures and still ends the session', async () => {
      reviewRepository.getProviderStats.mockRejectedValue(new Error('boom'));

      await expect(service.create(customerId, dto)).rejects.toThrow('boom');
      expect((await getSession()).endSession).toHaveBeenCalledTimes(1);
    });

    it('allows reviewing another booking of the same provider', async () => {
      const secondBookingId = new Types.ObjectId();
      bookingRepository.findById.mockResolvedValue(
        makeBooking({ _id: secondBookingId }),
      );

      await service.create(customerId, {
        ...dto,
        bookingId: secondBookingId.toString(),
      });

      expect(reviewRepository.createInSession).toHaveBeenCalledWith(
        expect.objectContaining({
          booking: secondBookingId,
          provider: providerObjectId,
        }),
        expect.anything(),
      );
    });
  });

  // ========================== update ==========================

  describe('update', () => {
    it('lets the owner update rating and recalculates stats', async () => {
      const result = await service.update(reviewId, customer, {
        rating: 2,
        comment: 'meh',
      });
      const s = await getSession();

      expect(reviewRepository.findById).toHaveBeenCalledWith(reviewId, s);
      expect(reviewRepository.updateByIdInSession).toHaveBeenCalledWith(
        reviewId,
        { rating: 2, comment: 'meh' },
        s,
      );
      expect(reviewRepository.applyProviderStats).toHaveBeenCalledWith(
        providerObjectId,
        expect.any(Object),
        s,
      );
      expect(result.rating).toBe(2);
    });

    it('does not recalculate stats for a comment-only edit', async () => {
      await service.update(reviewId, customer, { comment: 'edited' });

      expect(reviewRepository.applyProviderStats).not.toHaveBeenCalled();
    });

    it('rejects another customer', async () => {
      await expect(
        service.update(reviewId, stranger, { rating: 1 }),
      ).rejects.toThrow(ForbiddenException);
      expect(reviewRepository.updateByIdInSession).not.toHaveBeenCalled();
    });

    it('rejects a provider', async () => {
      await expect(
        service.update(reviewId, provider, { rating: 1 }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets an admin update any review', async () => {
      await service.update(reviewId, admin, { rating: 1, comment: 'x' });

      expect(reviewRepository.updateByIdInSession).toHaveBeenCalled();
      expect(reviewRepository.applyProviderStats).toHaveBeenCalled();
    });

    it('rejects an empty update', async () => {
      await expect(service.update(reviewId, customer, {})).rejects.toThrow(
        BadRequestException,
      );
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown review', async () => {
      reviewRepository.findById.mockResolvedValue(null);

      await expect(
        service.update(reviewId, customer, { rating: 3 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns 404 when the review was deleted concurrently', async () => {
      reviewRepository.updateByIdInSession.mockResolvedValue(null);

      await expect(
        service.update(reviewId, customer, { rating: 3 }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ========================== remove ==========================

  describe('remove', () => {
    it('lets the owner delete and recalculates stats', async () => {
      const result = await service.remove(reviewId, customer);
      const s = await getSession();

      expect(reviewRepository.deleteByIdInSession).toHaveBeenCalledWith(
        reviewId,
        s,
      );
      expect(reviewRepository.applyProviderStats).toHaveBeenCalledWith(
        providerObjectId,
        expect.any(Object),
        s,
      );
      expect(result.message).toBeDefined();
    });

    it('writes 0/0 when the last review is deleted', async () => {
      reviewRepository.getProviderStats.mockResolvedValue({ avg: 0, count: 0 });

      await service.remove(reviewId, customer);

      expect(reviewRepository.applyProviderStats).toHaveBeenCalledWith(
        providerObjectId,
        { avg: 0, count: 0 },
        expect.anything(),
      );
    });

    it('rejects another customer and a provider', async () => {
      await expect(service.remove(reviewId, stranger)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.remove(reviewId, provider)).rejects.toThrow(
        ForbiddenException,
      );
      expect(reviewRepository.deleteByIdInSession).not.toHaveBeenCalled();
    });

    it('lets an admin delete any review', async () => {
      await service.remove(reviewId, admin);

      expect(reviewRepository.deleteByIdInSession).toHaveBeenCalled();
    });

    it('returns 404 for an unknown review', async () => {
      reviewRepository.findById.mockResolvedValue(null);

      await expect(service.remove(reviewId, customer)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ========================== reads ==========================

  describe('getProviderReviews', () => {
    it('returns 404 when the provider does not exist', async () => {
      reviewRepository.providerExists.mockResolvedValue(false);

      await expect(
        service.getProviderReviews(providerId, {}),
      ).rejects.toThrow(NotFoundException);
      expect(reviewRepository.findPaginated).not.toHaveBeenCalled();
    });

    it('rejects an invalid provider id', async () => {
      await expect(service.getProviderReviews('bad', {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it('paginates, sorts newest first and returns public data only', async () => {
      reviewRepository.findPaginated.mockResolvedValue([
        makeReview({
          customer: { _id: customerObjectId, firstName: 'Ahmed' },
        }),
      ]);
      reviewRepository.countAll.mockResolvedValue(11);

      const result = await service.getProviderReviews(providerId, {
        page: 2,
        limit: 5,
      });

      expect(reviewRepository.findPaginated).toHaveBeenCalledWith(
        { provider: providerObjectId },
        expect.objectContaining({ page: 2, limit: 5, sortOrder: -1 }),
      );
      expect(result.total).toBe(11);
      expect(result.page).toBe(2);
      expect(result.data[0]).toEqual({
        firstName: 'Ahmed',
        rating: 4,
        comment: 'good',
        createdAt: new Date('2026-01-01'),
      });
      expect(Object.keys(result.data[0]).sort()).toEqual([
        'comment',
        'createdAt',
        'firstName',
        'rating',
      ]);
    });

    it('uses defaults and tolerates a deleted customer', async () => {
      reviewRepository.findPaginated.mockResolvedValue([
        makeReview({ customer: null }),
      ]);

      const result = await service.getProviderReviews(providerId, {});

      expect(result.page).toBe(1);
      expect(result.limit).toBe(10);
      expect(result.data[0].firstName).toBeNull();
    });
  });

  describe('getProviderStats', () => {
    it('computes average (1 decimal) and total from the real reviews', async () => {
      reviewRepository.getProviderStats.mockResolvedValue({
        avg: 4.3333,
        count: 3,
      });

      const result = await service.getProviderStats(providerId);

      expect(result).toEqual({
        providerId,
        averageRating: 4.3,
        totalReviews: 3,
      });
    });

    it('returns 0/0 for a provider without reviews', async () => {
      reviewRepository.getProviderStats.mockResolvedValue({ avg: 0, count: 0 });

      const result = await service.getProviderStats(providerId);

      expect(result.averageRating).toBe(0);
      expect(result.totalReviews).toBe(0);
    });

    it('returns 404 for an unknown provider', async () => {
      reviewRepository.providerExists.mockResolvedValue(false);

      await expect(service.getProviderStats(providerId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getAll (admin)', () => {
    it('applies providerId and rating filters with pagination and sorting', async () => {
      await service.getAll({
        providerId,
        rating: 4,
        page: 3,
        limit: 20,
        order: 'asc',
      });

      expect(reviewRepository.findPaginated).toHaveBeenCalledWith(
        { provider: providerObjectId, rating: 4 },
        expect.objectContaining({ page: 3, limit: 20, sortOrder: 1 }),
      );
      expect(reviewRepository.countAll).toHaveBeenCalledWith({
        provider: providerObjectId,
        rating: 4,
      });
    });

    it('defaults to newest first with no filters', async () => {
      const result = await service.getAll({});

      expect(reviewRepository.findPaginated).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ page: 1, limit: 10, sortOrder: -1 }),
      );
      expect(result).toEqual({ data: [], total: 0, page: 1, limit: 10 });
    });
  });

  describe('getMyReviews', () => {
    it('filters by the authenticated customer only', async () => {
      await service.getMyReviews(customerId, {});

      expect(reviewRepository.findPaginated).toHaveBeenCalledWith(
        { customer: customerObjectId },
        expect.objectContaining({ sortOrder: -1 }),
      );
    });
  });
});