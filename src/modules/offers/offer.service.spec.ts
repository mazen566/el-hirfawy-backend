import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OfferStatus, UserRole } from '../../common/index.js';
import {
  OfferRepository,
  ProviderOfferQuotaRepository,
  ServiceRequest,
  ServiceRequestStatus,
} from '../../models/index.js';
import { BookingService } from '../booking/booking.service.js';
import { OfferService } from './offer.service.js';

describe('OfferService', () => {
  let service: OfferService;

  let connection: any;
  let session: any;
  let serviceRequestModel: any;

  let offerRepository: any;
  let quotaRepository: any;
  let bookingService: any;

  const customerId = new Types.ObjectId().toString();
  const providerId = new Types.ObjectId().toString();
  const anotherProviderId = new Types.ObjectId().toString();
  const serviceRequestId = new Types.ObjectId().toString();
  const offerId = new Types.ObjectId().toString();

  const makeServiceRequest = (overrides = {}) => ({
    _id: new Types.ObjectId(serviceRequestId),
    customer: new Types.ObjectId(customerId),
    status: ServiceRequestStatus.PENDING,
    aiEstimatedMinPiastres: 10000,
    aiEstimatedMaxPiastres: 50000,
    preferredDate: {
      startDate: '2025-12-20',
      endDate: '2025-12-30',
    },
    preferredTime: {
      startTime: '09:00',
      endTime: '18:00',
    },
    ...overrides,
  });

  const makeOffer = (overrides = {}) => ({
    _id: new Types.ObjectId(offerId),
    provider: new Types.ObjectId(providerId),
    serviceRequest: new Types.ObjectId(serviceRequestId),
    proposedPricePiastres: 20000,
    status: OfferStatus.PENDING,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    ...overrides,
  });

  beforeEach(async () => {
    vi.clearAllMocks();

    session = {
      withTransaction: vi.fn(async (callback) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    };

    connection = {
      startSession: vi.fn().mockResolvedValue(session),
    };

    serviceRequestModel = {
      findById: vi.fn(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(makeServiceRequest()),
      })),

      findOneAndUpdate: vi.fn().mockResolvedValue(
        makeServiceRequest({
          status: ServiceRequestStatus.BOOKED,
        }),
      ),
    };

    offerRepository = {
      create: vi.fn().mockResolvedValue(makeOffer()),
      findById: vi.fn().mockResolvedValue(makeOffer()),
      findByProvider: vi.fn().mockResolvedValue([]),
      findManyByServiceRequest: vi.fn().mockResolvedValue([]),
      findByProviderAndServiceRequest: vi.fn().mockResolvedValue(null),
      findPendingByProvider: vi.fn().mockResolvedValue([]),
      countPendingByProvider: vi.fn().mockResolvedValue(0),
      findPendingByServiceRequest: vi.fn().mockResolvedValue([]),
      findAvailableServiceRequests: vi.fn().mockResolvedValue([]),
      updateOne: vi.fn().mockResolvedValue(makeOffer()),
      updateMany: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      findExpiredPendingOffers: vi.fn().mockResolvedValue([]),
    };

    quotaRepository = {
      findByProvider: vi.fn().mockResolvedValue({
        provider: new Types.ObjectId(providerId),
        pendingOffersCount: 0,
      }),

      createForNewProvider: vi.fn().mockResolvedValue({
        provider: new Types.ObjectId(providerId),
        pendingOffersCount: 0,
      }),

      acquireSlotAtomically: vi.fn().mockResolvedValue({
        provider: new Types.ObjectId(providerId),
        pendingOffersCount: 1,
      }),

      releaseSlotAtomically: vi.fn().mockResolvedValue({
        provider: new Types.ObjectId(providerId),
        pendingOffersCount: 0,
      }),
    };

    bookingService = {
      create: vi.fn().mockResolvedValue({
        _id: new Types.ObjectId(),
        status: 'CONFIRMED',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OfferService,
        {
          provide: getConnectionToken(),
          useValue: connection,
        },
        {
          provide: getModelToken(ServiceRequest.name),
          useValue: serviceRequestModel,
        },
        {
          provide: OfferRepository,
          useValue: offerRepository,
        },
        {
          provide: ProviderOfferQuotaRepository,
          useValue: quotaRepository,
        },
        {
          provide: BookingService,
          useValue: bookingService,
        },
      ],
    }).compile();

    service = module.get<OfferService>(OfferService);
  });

  // ==========================================
  // CREATE
  // ==========================================

  describe('create', () => {
    const dto = {
      serviceRequest: serviceRequestId,
      proposedPricePiastres: 20000,
      appointmentDate: '2025-12-25',
      appointmentTime: '14:30',
      description: 'I will fix your plumbing issue professionally.',
    };

    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should create an offer successfully', async () => {
      const result = await service.create(providerId, dto as any);

      expect(connection.startSession).toHaveBeenCalled();
      expect(quotaRepository.createForNewProvider).toHaveBeenCalled();
      expect(quotaRepository.acquireSlotAtomically).toHaveBeenCalled();
      expect(offerRepository.create).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw BadRequestException when provider ID is invalid', async () => {
      await expect(service.create('invalid-id', dto as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException when service request ID is invalid', async () => {
      await expect(
        service.create(providerId, {
          ...dto,
          serviceRequest: 'invalid-id',
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when proposed price is not a positive integer', async () => {
      await expect(
        service.create(providerId, {
          ...dto,
          proposedPricePiastres: 0,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when description is missing', async () => {
      await expect(
        service.create(providerId, {
          ...dto,
          description: '',
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when service request does not exist', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(null),
      }));

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException when request is not pending', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(
          makeServiceRequest({
            status: ServiceRequestStatus.BOOKED,
          }),
        ),
      }));

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should prevent customer from creating an offer on own request', async () => {
      await expect(service.create(customerId, dto as any)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should reject price below AI estimated minimum', async () => {
      await expect(
        service.create(providerId, {
          ...dto,
          proposedPricePiastres: 5000,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject price above AI estimated maximum', async () => {
      await expect(
        service.create(providerId, {
          ...dto,
          proposedPricePiastres: 60000,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject duplicate pending offer', async () => {
      offerRepository.findByProviderAndServiceRequest.mockResolvedValue(
        makeOffer(),
      );

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw NotFoundException when provider quota does not exist', async () => {
      quotaRepository.findByProvider.mockResolvedValue(null);

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException when quota count is inconsistent', async () => {
      quotaRepository.findByProvider.mockResolvedValue({
        provider: new Types.ObjectId(providerId),
        pendingOffersCount: 2,
      });

      offerRepository.countPendingByProvider.mockResolvedValue(1);

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        ConflictException,
      );

      expect(quotaRepository.acquireSlotAtomically).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when provider reached maximum pending offers', async () => {
      quotaRepository.acquireSlotAtomically.mockRejectedValue(
        new ConflictException(
          'Provider can have a maximum of 4 pending offers.',
        ),
      );

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        ConflictException,
      );

      expect(offerRepository.create).not.toHaveBeenCalled();
    });

    it('should convert duplicate key error into ConflictException', async () => {
      offerRepository.create.mockRejectedValue({
        code: 11000,
      });

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should end transaction session when creation fails', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(null),
      }));

      await expect(service.create(providerId, dto as any)).rejects.toThrow(
        NotFoundException,
      );

      expect(session.endSession).toHaveBeenCalled();
    });
  });

  // ==========================================
  // FIND BY PROVIDER
  // ==========================================

  describe('findByProvider', () => {
    it('should retrieve provider offers successfully', async () => {
      const offers = [makeOffer()];
      offerRepository.findByProvider.mockResolvedValue(offers);

      const result = await service.findByProvider(providerId);

      expect(offerRepository.findByProvider).toHaveBeenCalledWith(providerId);
      expect(result).toEqual(offers);
    });

    it('should throw BadRequestException when provider ID is invalid', async () => {
      await expect(service.findByProvider('invalid-id')).rejects.toThrow(
        BadRequestException,
      );

      expect(offerRepository.findByProvider).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // FIND BY SERVICE REQUEST
  // ==========================================

  describe('findByServiceRequest', () => {
    it('should retrieve offers for request owner', async () => {
      const offers = [makeOffer()];
      offerRepository.findManyByServiceRequest.mockResolvedValue(offers);

      const result = await service.findByServiceRequest(
        serviceRequestId,
        customerId,
        UserRole.CUSTOMER,
      );

      expect(offerRepository.findManyByServiceRequest).toHaveBeenCalledWith(
        serviceRequestId,
      );

      expect(result).toEqual(offers);
    });

    it('should allow provider to retrieve own offer', async () => {
      const offer = makeOffer();

      offerRepository.findByProviderAndServiceRequest.mockResolvedValue(offer);

      const result = await service.findByServiceRequest(
        serviceRequestId,
        providerId,
        UserRole.PROVIDER,
      );

      expect(
        offerRepository.findByProviderAndServiceRequest,
      ).toHaveBeenCalledWith(providerId, serviceRequestId);

      expect(result).toEqual([offer]);
    });

    it('should return empty array when provider has no offer', async () => {
      offerRepository.findByProviderAndServiceRequest.mockResolvedValue(null);

      const result = await service.findByServiceRequest(
        serviceRequestId,
        providerId,
        UserRole.PROVIDER,
      );

      expect(result).toEqual([]);
    });

    it('should throw ForbiddenException when customer does not own request', async () => {
      await expect(
        service.findByServiceRequest(
          serviceRequestId,
          anotherProviderId,
          UserRole.CUSTOMER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw BadRequestException when service request ID is invalid', async () => {
      await expect(
        service.findByServiceRequest(
          'invalid-id',
          customerId,
          UserRole.CUSTOMER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when user ID is invalid', async () => {
      await expect(
        service.findByServiceRequest(
          serviceRequestId,
          'invalid-id',
          UserRole.CUSTOMER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw ConflictException when provider views offers for a booked request', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(
          makeServiceRequest({
            status: ServiceRequestStatus.BOOKED,
          }),
        ),
      }));

      await expect(
        service.findByServiceRequest(
          serviceRequestId,
          providerId,
          UserRole.PROVIDER,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ForbiddenException for unsupported role', async () => {
      await expect(
        service.findByServiceRequest(
          serviceRequestId,
          providerId,
          UserRole.ADMIN,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ==========================================
  // ACCEPT OFFER
  // ==========================================

  describe('acceptOffer', () => {
    it('should accept offer and create booking successfully', async () => {
      const offer = makeOffer();

      offerRepository.findById.mockResolvedValue(offer);
      offerRepository.findPendingByServiceRequest.mockResolvedValue([offer]);

      const result = await service.acceptOffer(offerId, customerId);

      expect(serviceRequestModel.findOneAndUpdate).toHaveBeenCalled();
      expect(offerRepository.updateOne).toHaveBeenCalled();
      expect(bookingService.create).toHaveBeenCalled();
      expect(offerRepository.updateMany).toHaveBeenCalled();
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.message).toBe('Offer accepted successfully.');
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw BadRequestException when offer ID is invalid', async () => {
      await expect(
        service.acceptOffer('invalid-id', customerId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when customer ID is invalid', async () => {
      await expect(service.acceptOffer(offerId, 'invalid-id')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException when offer does not exist', async () => {
      offerRepository.findById.mockResolvedValue(null);

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException when customer does not own request', async () => {
      await expect(
        service.acceptOffer(offerId, anotherProviderId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when offer is expired', async () => {
      offerRepository.findById.mockResolvedValue(
        makeOffer({
          expiresAt: new Date(Date.now() - 1000),
        }),
      );

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when offer is not pending', async () => {
      offerRepository.findById.mockResolvedValue(
        makeOffer({
          status: OfferStatus.ACCEPTED,
        }),
      );

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when request is not pending', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(
          makeServiceRequest({
            status: ServiceRequestStatus.BOOKED,
          }),
        ),
      }));

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when request update fails', async () => {
      serviceRequestModel.findOneAndUpdate.mockResolvedValue(null);

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when offer update fails', async () => {
      offerRepository.updateOne.mockResolvedValue(null);

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should end session when acceptance fails', async () => {
      offerRepository.findById.mockResolvedValue(null);

      await expect(service.acceptOffer(offerId, customerId)).rejects.toThrow(
        NotFoundException,
      );

      expect(session.endSession).toHaveBeenCalled();
    });
  });

  // ==========================================
  // REJECT OFFER
  // ==========================================

  describe('rejectOffer', () => {
    it('should reject offer successfully', async () => {
      const result = await service.rejectOffer(offerId, customerId);

      expect(offerRepository.updateOne).toHaveBeenCalled();
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalled();
      expect(result.message).toBe('Offer rejected successfully.');
    });

    it('should throw BadRequestException when offer ID is invalid', async () => {
      await expect(
        service.rejectOffer('invalid-id', customerId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when offer does not exist', async () => {
      offerRepository.findById.mockResolvedValue(null);

      await expect(service.rejectOffer(offerId, customerId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException when customer does not own request', async () => {
      await expect(
        service.rejectOffer(offerId, anotherProviderId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when offer is not pending', async () => {
      offerRepository.findById.mockResolvedValue(
        makeOffer({
          status: OfferStatus.REJECTED,
        }),
      );

      await expect(service.rejectOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when request is not pending', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(
          makeServiceRequest({
            status: ServiceRequestStatus.BOOKED,
          }),
        ),
      }));

      await expect(service.rejectOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when offer update fails', async () => {
      offerRepository.updateOne.mockResolvedValue(null);

      await expect(service.rejectOffer(offerId, customerId)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ==========================================
  // WITHDRAW OFFER
  // ==========================================

  describe('withdrawOffer', () => {
    it('should withdraw offer successfully', async () => {
      const result = await service.withdrawOffer(offerId, providerId);

      expect(offerRepository.updateOne).toHaveBeenCalled();
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalled();
      expect(result.message).toBe('Offer withdrawn successfully.');
    });

    it('should throw BadRequestException when offer ID is invalid', async () => {
      await expect(
        service.withdrawOffer('invalid-id', providerId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when offer does not exist', async () => {
      offerRepository.findById.mockResolvedValue(null);

      await expect(service.withdrawOffer(offerId, providerId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException when offer belongs to another provider', async () => {
      await expect(
        service.withdrawOffer(offerId, anotherProviderId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when offer is not pending', async () => {
      offerRepository.findById.mockResolvedValue(
        makeOffer({
          status: OfferStatus.WITHDRAWN,
        }),
      );

      await expect(service.withdrawOffer(offerId, providerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when request is not pending', async () => {
      serviceRequestModel.findById.mockImplementation(() => ({
        session: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(
          makeServiceRequest({
            status: ServiceRequestStatus.BOOKED,
          }),
        ),
      }));

      await expect(service.withdrawOffer(offerId, providerId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException when offer update fails', async () => {
      offerRepository.updateOne.mockResolvedValue(null);

      await expect(service.withdrawOffer(offerId, providerId)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ==========================================
  // EXPIRE OFFERS FOR REQUEST
  // ==========================================

  describe('expireOffersForRequest', () => {
    it('should expire overdue offers for a request', async () => {
      const expiredOffer = makeOffer({
        expiresAt: new Date(Date.now() - 1000),
      });

      offerRepository.findPendingByServiceRequest.mockResolvedValue([
        expiredOffer,
      ]);

      offerRepository.findExpiredPendingOffers.mockResolvedValue([
        expiredOffer,
      ]);

      const result = await service.expireOffersForRequest(serviceRequestId);

      expect(offerRepository.updateMany).toHaveBeenCalled();
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalled();
      expect(result.expiredCount).toBe(1);
    });

    it('should return zero when request has no pending offers', async () => {
      offerRepository.findPendingByServiceRequest.mockResolvedValue([]);

      const result = await service.expireOffersForRequest(serviceRequestId);

      expect(result.expiredCount).toBe(0);
      expect(offerRepository.findExpiredPendingOffers).not.toHaveBeenCalled();
    });

    it('should return zero when request has no expired offers', async () => {
      offerRepository.findPendingByServiceRequest.mockResolvedValue([
        makeOffer(),
      ]);

      offerRepository.findExpiredPendingOffers.mockResolvedValue([]);

      const result = await service.expireOffersForRequest(serviceRequestId);

      expect(result.expiredCount).toBe(0);
      expect(offerRepository.updateMany).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when service request ID is invalid', async () => {
      await expect(
        service.expireOffersForRequest('invalid-id'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ==========================================
  // CHECK AND EXPIRE OVERDUE
  // ==========================================

  describe('checkAndExpireOverdue', () => {
    it('should expire overdue offers successfully', async () => {
      const expiredOffer = makeOffer({
        expiresAt: new Date(Date.now() - 1000),
      });

      offerRepository.findExpiredPendingOffers.mockResolvedValue([
        expiredOffer,
      ]);

      const result = await service.checkAndExpireOverdue();

      expect(offerRepository.findExpiredPendingOffers).toHaveBeenCalled();
      expect(offerRepository.updateMany).toHaveBeenCalled();
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalled();
      expect(result.expiredCount).toBe(1);
    });

    it('should return zero when no overdue offers exist', async () => {
      offerRepository.findExpiredPendingOffers.mockResolvedValue([]);

      const result = await service.checkAndExpireOverdue();

      expect(result.expiredCount).toBe(0);
      expect(offerRepository.updateMany).not.toHaveBeenCalled();
    });

    it('should release quota for every expired offer', async () => {
      const firstOffer = makeOffer({
        provider: new Types.ObjectId(providerId),
      });

      const secondOffer = makeOffer({
        _id: new Types.ObjectId(),
        provider: new Types.ObjectId(anotherProviderId),
      });

      offerRepository.findExpiredPendingOffers.mockResolvedValue([
        firstOffer,
        secondOffer,
      ]);

      const result = await service.checkAndExpireOverdue();

      expect(result.expiredCount).toBe(2);
      expect(quotaRepository.releaseSlotAtomically).toHaveBeenCalledTimes(2);
    });
  });

  // ==========================================
  // GET PENDING COUNT
  // ==========================================

  describe('getPendingCountByProvider', () => {
    it('should return pending offers count successfully', async () => {
      offerRepository.countPendingByProvider.mockResolvedValue(3);

      const result = await service.getPendingCountByProvider(providerId);

      expect(offerRepository.countPendingByProvider).toHaveBeenCalledWith(
        providerId,
      );

      expect(result).toBe(3);
    });

    it('should return zero when provider has no pending offers', async () => {
      offerRepository.countPendingByProvider.mockResolvedValue(0);

      const result = await service.getPendingCountByProvider(providerId);

      expect(result).toBe(0);
    });

    it('should throw BadRequestException when provider ID is invalid', async () => {
      await expect(
        service.getPendingCountByProvider('invalid-id'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ==========================================
  // FIND AVAILABLE REQUESTS
  // ==========================================

  describe('findAvailableRequests', () => {
    it('should return only PENDING service requests', async () => {
      const pendingRequest = makeServiceRequest({ status: ServiceRequestStatus.PENDING });
      const bookedRequest = makeServiceRequest({ status: ServiceRequestStatus.BOOKED });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([pendingRequest]);

      const result = await service.findAvailableRequests(providerId);

      expect(offerRepository.findAvailableServiceRequests).toHaveBeenCalledWith(providerId);
      expect(result).toHaveLength(1);
      expect(result[0].status).toBe(ServiceRequestStatus.PENDING);
    });

    it('should exclude requests where provider has PENDING offer', async () => {
      const requestWithPendingOffer = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2dd') });
      const requestWithoutOffer = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2de') });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([requestWithoutOffer]);

      const result = await service.findAvailableRequests(providerId);

      expect(result).toHaveLength(1);
      expect(result[0]._id.toString()).toBe('6af0b0d48a7264b67ecdd2de');
    });

    it('should not exclude requests with only REJECTED offer', async () => {
      const requestWithRejectedOffer = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2dd') });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([requestWithRejectedOffer]);

      const result = await service.findAvailableRequests(providerId);

      expect(result).toHaveLength(1);
      expect(result[0]._id.toString()).toBe('6af0b0d48a7264b67ecdd2dd');
    });

    it('should not exclude requests with only WITHDRAWN offer', async () => {
      const requestWithWithdrawnOffer = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2df') });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([requestWithWithdrawnOffer]);

      const result = await service.findAvailableRequests(providerId);

      expect(result).toHaveLength(1);
      expect(result[0]._id.toString()).toBe('6af0b0d48a7264b67ecdd2df');
    });

    it('should not exclude requests with only EXPIRED offer', async () => {
      const requestWithExpiredOffer = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2d0') });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([requestWithExpiredOffer]);

      const result = await service.findAvailableRequests(providerId);

      expect(result).toHaveLength(1);
      expect(result[0]._id.toString()).toBe('6af0b0d48a7264b67ecdd2d0');
    });

    it('should include correct offersCount', async () => {
      const request = makeServiceRequest({ _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2dd') });
      const requestsWithCount = [{ ...request, offersCount: 3 }];

      offerRepository.findAvailableServiceRequests.mockResolvedValue(requestsWithCount);

      const result = await service.findAvailableRequests(providerId);

      expect(result[0].offersCount).toBe(3);
    });

    it('should include customer name and category population', async () => {
      const request = makeServiceRequest({
        _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2dd'),
        customer: { _id: new Types.ObjectId(customerId), firstName: 'Ahmed', lastName: 'Ali' },
        category: { _id: new Types.ObjectId('6aea6eb4160bf14f2c57de52'), name: 'Plumbing' },
      });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([request]);

      const result = await service.findAvailableRequests(providerId);

      expect(result[0].customer).toBeDefined();
      expect(result[0].customer.firstName).toBe('Ahmed');
      expect(result[0].customer.lastName).toBe('Ali');
      expect(result[0].category).toBeDefined();
      expect(result[0].category.name).toBe('Plumbing');
    });

    it('should map address, location, preferredDate, preferredTime, images, and price fields correctly', async () => {
      const request = makeServiceRequest({
        _id: new Types.ObjectId('6af0b0d48a7264b67ecdd2dd'),
        title: 'Test Request',
        description: 'Test Description',
        address: { district: 'Maadi', street: 'Street 9', apartment: '5', floor: '2' },
        location: { type: 'Point', coordinates: [31.2, 30.0] },
        preferredDate: { startDate: '2025-12-20', endDate: '2025-12-22' },
        preferredTime: { startTime: '09:00', endTime: '14:00' },
        images: ['img1.jpg', 'img2.jpg'],
        aiEstimatedMinPiastres: 50000,
        aiEstimatedMaxPiastres: 80000,
        customerOfferPiastres: 65000,
      });

      offerRepository.findAvailableServiceRequests.mockResolvedValue([request]);

      const result = await service.findAvailableRequests(providerId);

      expect(result[0].title).toBe('Test Request');
      expect(result[0].description).toBe('Test Description');
      expect(result[0].address).toEqual({ district: 'Maadi', street: 'Street 9', apartment: '5', floor: '2' });
      expect(result[0].location).toEqual({ type: 'Point', coordinates: [31.2, 30.0] });
      expect(result[0].preferredDate).toEqual({ startDate: '2025-12-20', endDate: '2025-12-22' });
      expect(result[0].preferredTime).toEqual({ startTime: '09:00', endTime: '14:00' });
      expect(result[0].images).toEqual(['img1.jpg', 'img2.jpg']);
      expect(result[0].aiEstimatedMinPiastres).toBe(50000);
      expect(result[0].aiEstimatedMaxPiastres).toBe(80000);
      expect(result[0].customerOfferPiastres).toBe(65000);
    });

    it('should return empty array when no available requests', async () => {
      offerRepository.findAvailableServiceRequests.mockResolvedValue([]);

      const result = await service.findAvailableRequests(providerId);

      expect(result).toEqual([]);
    });

    it('should throw BadRequestException when provider ID is invalid', async () => {
      await expect(service.findAvailableRequests('invalid-id')).rejects.toThrow(BadRequestException);
      expect(offerRepository.findAvailableServiceRequests).not.toHaveBeenCalled();
    });

    it('should handle repository errors', async () => {
      offerRepository.findAvailableServiceRequests.mockRejectedValue(new Error('DB error'));

      await expect(service.findAvailableRequests(providerId)).rejects.toThrow('DB error');
    });
  });
});
