import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingStatus, UserRole } from '../../common/index.js';
import { BookingRepository, ProviderRepository } from '../../models/index.js';
import { CloudinaryService } from '../../common/helpers/cloudinary.service.js';
import { BookingService } from './booking.service.js';

describe('BookingService', () => {
  let service: BookingService;

  let bookingRepository: any;
  let connection: any;
  let session: any;
  let cloudinaryService: any;
  let providerRepository: any;

  const customerId = new Types.ObjectId().toString();
  const providerId = new Types.ObjectId().toString();
  const anotherUserId = new Types.ObjectId().toString();
  const bookingId = new Types.ObjectId().toString();

  const makeBooking = (overrides = {}) => ({
    _id: new Types.ObjectId(bookingId),
    offerId: new Types.ObjectId(),
    serviceRequestId: new Types.ObjectId(),
    customerId: new Types.ObjectId(customerId),
    providerId: new Types.ObjectId(providerId),
    agreedPricePiastres: 20000,
    platformFeeRate: 0.15,
    platformFeeAmountPiastres: 3000,
    status: BookingStatus.CONFIRMED,
    customerConfirmedAt: null,
    providerConfirmedAt: null,
    appointmentDate: '2025-12-25',
    appointmentTime: '14:30',
    providerBeforeImages: [],
    providerAfterImages: [],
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

    bookingRepository = {
      create: vi.fn().mockResolvedValue(makeBooking()),

      findById: vi.fn().mockResolvedValue(makeBooking()),

      findOneAndUpdate: vi.fn().mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
        }),
      ),

      findByCustomer: vi.fn().mockResolvedValue([]),

      findByProvider: vi.fn().mockResolvedValue([]),
    };

    cloudinaryService = {
      uploadImage: vi.fn().mockResolvedValue({
        public_id: 'test-public-id',
        secure_url: 'https://cloudinary.com/test-image.jpg',
      }),
      deleteImage: vi.fn().mockResolvedValue(undefined),
    };

    providerRepository = {
      incrementCompletedServices: vi.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingService,
        {
          provide: BookingRepository,
          useValue: bookingRepository,
        },
        {
          provide: ProviderRepository,
          useValue: providerRepository,
        },
        {
          provide: getConnectionToken(),
          useValue: connection,
        },
        {
          provide: CloudinaryService,
          useValue: cloudinaryService,
        },
      ],
    }).compile();

    service = module.get<BookingService>(BookingService);
  });

  // ==========================================
  // CREATE
  // ==========================================

  describe('create', () => {
    const bookingData = {
      offerId: new Types.ObjectId(),
      serviceRequestId: new Types.ObjectId(),
      customerId: new Types.ObjectId(customerId),
      providerId: new Types.ObjectId(providerId),
      agreedPricePiastres: 20000,
      appointmentDate: '2025-12-25',
      appointmentTime: '14:30',
    };

    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should create a booking successfully', async () => {
      const result = await service.create(bookingData);

      expect(bookingRepository.create).toHaveBeenCalledTimes(1);
      expect(bookingRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...bookingData,
          platformFeeRate: 0.15,
          platformFeeAmountPiastres: 3000,
          status: BookingStatus.CONFIRMED,
        }),
        undefined,
      );

      expect(result).toBeDefined();
    });

    it('should calculate platform fee correctly', async () => {
      await service.create({
        ...bookingData,
        agreedPricePiastres: 10000,
      });

      expect(bookingRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          platformFeeRate: 0.15,
          platformFeeAmountPiastres: 1500,
        }),
        undefined,
      );
    });

    it('should round platform fee correctly', async () => {
      await service.create({
        ...bookingData,
        agreedPricePiastres: 10001,
      });

      expect(bookingRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          platformFeeAmountPiastres: 1500,
        }),
        undefined,
      );
    });

    it('should pass transaction session to repository', async () => {
      const fakeSession = {} as any;

      await service.create(bookingData, fakeSession);

      expect(bookingRepository.create).toHaveBeenCalledWith(
        expect.any(Object),
        fakeSession,
      );
    });

    it('should throw BadRequestException when price is zero', async () => {
      await expect(
        service.create({
          ...bookingData,
          agreedPricePiastres: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.create).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when price is negative', async () => {
      await expect(
        service.create({
          ...bookingData,
          agreedPricePiastres: -100,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when price is not an integer', async () => {
      await expect(
        service.create({
          ...bookingData,
          agreedPricePiastres: 100.5,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when price is NaN', async () => {
      await expect(
        service.create({
          ...bookingData,
          agreedPricePiastres: Number.NaN,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when appointmentDate format is invalid', async () => {
      await expect(
        service.create({
          ...bookingData,
          appointmentDate: 'invalid-date',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when appointmentTime format is invalid', async () => {
      await expect(
        service.create({
          ...bookingData,
          appointmentTime: 'invalid-time',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ==========================================
  // START BOOKING
  // ==========================================

  describe('startBooking', () => {
    it('should start booking successfully when before images exist', async () => {
      const booking = makeBooking({
        providerBeforeImages: ['https://example.com/before1.jpg'],
      });

      const updatedBooking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerBeforeImages: ['https://example.com/before1.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(updatedBooking);

      const result = await service.startBooking(bookingId, providerId);

      expect(bookingRepository.findById).toHaveBeenCalledWith(bookingId);

      expect(bookingRepository.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: expect.any(Types.ObjectId),
          providerId: expect.any(Types.ObjectId),
          status: BookingStatus.CONFIRMED,
        },
        {
          $set: {
            status: BookingStatus.IN_PROGRESS,
          },
        },
      );

      expect(result.status).toBe(BookingStatus.IN_PROGRESS);
    });

    it('should throw ConflictException when no before images', async () => {
      const booking = makeBooking({
        providerBeforeImages: [],
      });

      bookingRepository.findById.mockResolvedValue(booking);

      await expect(service.startBooking(bookingId, providerId)).rejects.toThrow(
        ConflictException,
      );

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when booking ID is invalid', async () => {
      await expect(
        service.startBooking('invalid-id', providerId),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.findById).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when provider ID is invalid', async () => {
      await expect(
        service.startBooking(bookingId, 'invalid-id'),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.findById).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when booking does not exist', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(service.startBooking(bookingId, providerId)).rejects.toThrow(
        NotFoundException,
      );

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException when provider is not assigned to booking', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          providerId: new Types.ObjectId(anotherUserId),
        }),
      );

      await expect(service.startBooking(bookingId, providerId)).rejects.toThrow(
        ForbiddenException,
      );

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when booking is not confirmed', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
        }),
      );

      await expect(service.startBooking(bookingId, providerId)).rejects.toThrow(
        ConflictException,
      );

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when atomic update fails', async () => {
      const booking = makeBooking({
        providerBeforeImages: ['https://example.com/before1.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(null);

      await expect(service.startBooking(bookingId, providerId)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ==========================================
  // CONFIRM COMPLETION
  // ==========================================

  describe('confirmCompletion', () => {
    it('should allow customer to confirm completion', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: ['https://example.com/after1.jpg'],
      });

      const updatedBooking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        customerConfirmedAt: new Date(),
        providerAfterImages: ['https://example.com/after1.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(updatedBooking);

      const result = await service.confirmCompletion(bookingId, customerId);

      expect(connection.startSession).toHaveBeenCalled();
      expect(bookingRepository.findById).toHaveBeenCalledWith(
        bookingId,
        session,
      );

      expect(bookingRepository.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: bookingId,
          status: BookingStatus.IN_PROGRESS,
          customerConfirmedAt: null,
        }),
        expect.objectContaining({
          $set: expect.objectContaining({
            customerConfirmedAt: expect.any(Date),
          }),
        }),
        { session },
      );

      expect(result).toEqual(updatedBooking);
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should allow provider to confirm completion when after images exist', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: ['https://example.com/after1.jpg'],
      });

      const updatedBooking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerConfirmedAt: new Date(),
        providerAfterImages: ['https://example.com/after1.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(updatedBooking);

      const result = await service.confirmCompletion(bookingId, providerId);

      expect(bookingRepository.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: bookingId,
          status: BookingStatus.IN_PROGRESS,
          providerConfirmedAt: null,
        }),
        expect.objectContaining({
          $set: expect.objectContaining({
            providerConfirmedAt: expect.any(Date),
          }),
        }),
        { session },
      );

      expect(result).toEqual(updatedBooking);
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw ConflictException when provider confirms without after images', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: [],
      });

      bookingRepository.findById.mockResolvedValue(booking);

      await expect(
        service.confirmCompletion(bookingId, providerId),
      ).rejects.toThrow(ConflictException);

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should mark booking as completed when customer confirms after provider', async () => {
      const providerConfirmedAt = new Date();

      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
          providerConfirmedAt,
          providerAfterImages: ['https://example.com/after1.jpg'],
        }),
      );

      bookingRepository.findOneAndUpdate.mockResolvedValue(
        makeBooking({
          status: BookingStatus.COMPLETED,
          providerConfirmedAt,
          customerConfirmedAt: new Date(),
          providerAfterImages: ['https://example.com/after1.jpg'],
        }),
      );

      await service.confirmCompletion(bookingId, customerId);

      const updateCall = bookingRepository.findOneAndUpdate.mock.calls[0];

      expect(updateCall[1].$set).toEqual(
        expect.objectContaining({
          status: BookingStatus.COMPLETED,
        }),
      );
    });

    it('should mark booking as completed when provider confirms after customer', async () => {
      const customerConfirmedAt = new Date();

      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
          customerConfirmedAt,
          providerAfterImages: ['https://example.com/after1.jpg'],
        }),
      );

      bookingRepository.findOneAndUpdate.mockResolvedValue(
        makeBooking({
          status: BookingStatus.COMPLETED,
          customerConfirmedAt,
          providerConfirmedAt: new Date(),
          providerAfterImages: ['https://example.com/after1.jpg'],
        }),
      );

      await service.confirmCompletion(bookingId, providerId);

      const updateCall = bookingRepository.findOneAndUpdate.mock.calls[0];

      expect(updateCall[1].$set).toEqual(
        expect.objectContaining({
          status: BookingStatus.COMPLETED,
        }),
      );
    });

    it('should throw BadRequestException when booking ID is invalid', async () => {
      await expect(
        service.confirmCompletion('invalid-id', customerId),
      ).rejects.toThrow(BadRequestException);

      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when user ID is invalid', async () => {
      await expect(
        service.confirmCompletion(bookingId, 'invalid-id'),
      ).rejects.toThrow(BadRequestException);

      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when booking does not exist', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(
        service.confirmCompletion(bookingId, customerId),
      ).rejects.toThrow(NotFoundException);

      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw ForbiddenException when user is not assigned to booking', async () => {
      await expect(
        service.confirmCompletion(bookingId, anotherUserId),
      ).rejects.toThrow(ForbiddenException);

      expect(session.endSession).toHaveBeenCalled();
      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when booking is not in progress', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.CONFIRMED,
        }),
      );

      await expect(
        service.confirmCompletion(bookingId, customerId),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when customer already confirmed completion', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
          customerConfirmedAt: new Date(),
        }),
      );

      await expect(
        service.confirmCompletion(bookingId, customerId),
      ).rejects.toThrow(ConflictException);

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when provider already confirmed completion', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
          providerConfirmedAt: new Date(),
          providerAfterImages: ['https://example.com/after1.jpg'],
        }),
      );

      await expect(
        service.confirmCompletion(bookingId, providerId),
      ).rejects.toThrow(ConflictException);

      expect(bookingRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should throw ConflictException when confirmation update fails', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: ['https://example.com/after1.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.confirmCompletion(bookingId, customerId),
      ).rejects.toThrow(ConflictException);
    });

    it('should end session even when confirmation fails', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(
        service.confirmCompletion(bookingId, customerId),
      ).rejects.toThrow(NotFoundException);

      expect(session.endSession).toHaveBeenCalledTimes(1);
    });
  });

  // ==========================================
  // UPLOAD BEFORE IMAGES
  // ==========================================

  describe('uploadBeforeImage', () => {
    const mockFile = {
      buffer: Buffer.from('test'),
      originalname: 'test.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
    } as Express.Multer.File;

    it('should upload before image successfully', async () => {
      const booking = makeBooking({
        status: BookingStatus.CONFIRMED,
        providerBeforeImages: [],
      });

      const updatedBooking = makeBooking({
        status: BookingStatus.CONFIRMED,
        providerBeforeImages: ['https://cloudinary.com/test-image.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(updatedBooking);

      const result = await service.uploadBeforeImage(
        bookingId,
        providerId,
        mockFile,
      );

      expect(cloudinaryService.uploadImage).toHaveBeenCalledWith(
        mockFile,
        'el-hirfawy/booking/provider-before-images',
      );
      expect(bookingRepository.findOneAndUpdate).toHaveBeenCalled();
      expect(result.providerBeforeImages).toContain(
        'https://cloudinary.com/test-image.jpg',
      );
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw BadRequestException when no file uploaded', async () => {
      await expect(
        service.uploadBeforeImage(bookingId, providerId, null as any),
      ).rejects.toThrow(BadRequestException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when booking does not exist', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(
        service.uploadBeforeImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when provider is not assigned', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.CONFIRMED,
          providerId: new Types.ObjectId(anotherUserId),
        }),
      );

      await expect(
        service.uploadBeforeImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when booking status is not CONFIRMED', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
        }),
      );

      await expect(
        service.uploadBeforeImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ConflictException);
    });

    it('should delete Cloudinary image and throw when MongoDB save fails', async () => {
      const booking = makeBooking({
        status: BookingStatus.CONFIRMED,
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.uploadBeforeImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ConflictException);

      expect(cloudinaryService.deleteImage).toHaveBeenCalledWith(
        'test-public-id',
      );
    });
  });

  // ==========================================
  // UPLOAD AFTER IMAGES
  // ==========================================

  describe('uploadAfterImage', () => {
    const mockFile = {
      buffer: Buffer.from('test'),
      originalname: 'test.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
    } as Express.Multer.File;

    it('should upload after image successfully', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: [],
      });

      const updatedBooking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
        providerAfterImages: ['https://cloudinary.com/test-image.jpg'],
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(updatedBooking);

      const result = await service.uploadAfterImage(
        bookingId,
        providerId,
        mockFile,
      );

      expect(cloudinaryService.uploadImage).toHaveBeenCalledWith(
        mockFile,
        'el-hirfawy/booking/provider-after-images',
      );
      expect(bookingRepository.findOneAndUpdate).toHaveBeenCalled();
      expect(result.providerAfterImages).toContain(
        'https://cloudinary.com/test-image.jpg',
      );
      expect(session.endSession).toHaveBeenCalled();
    });

    it('should throw BadRequestException when no file uploaded', async () => {
      await expect(
        service.uploadAfterImage(bookingId, providerId, null as any),
      ).rejects.toThrow(BadRequestException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when booking does not exist', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(
        service.uploadAfterImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when provider is not assigned', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.IN_PROGRESS,
          providerId: new Types.ObjectId(anotherUserId),
        }),
      );

      await expect(
        service.uploadAfterImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException when booking status is not IN_PROGRESS', async () => {
      bookingRepository.findById.mockResolvedValue(
        makeBooking({
          status: BookingStatus.CONFIRMED,
        }),
      );

      await expect(
        service.uploadAfterImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ConflictException);
    });

    it('should delete Cloudinary image and throw when MongoDB save fails', async () => {
      const booking = makeBooking({
        status: BookingStatus.IN_PROGRESS,
      });

      bookingRepository.findById.mockResolvedValue(booking);
      bookingRepository.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.uploadAfterImage(bookingId, providerId, mockFile),
      ).rejects.toThrow(ConflictException);

      expect(cloudinaryService.deleteImage).toHaveBeenCalledWith(
        'test-public-id',
      );
    });
  });

  // ==========================================
  // FIND BY USER ROLE
  // ==========================================

  describe('findByUserRole', () => {
    it('should return customer bookings', async () => {
      const bookings = [makeBooking()];

      bookingRepository.findByCustomer.mockResolvedValue(bookings);

      const result = await service.findByUserRole(
        customerId,
        UserRole.CUSTOMER,
      );

      expect(bookingRepository.findByCustomer).toHaveBeenCalledWith(customerId);

      expect(result).toEqual(bookings);
    });

    it('should return provider bookings', async () => {
      const bookings = [makeBooking()];

      bookingRepository.findByProvider.mockResolvedValue(bookings);

      const result = await service.findByUserRole(
        providerId,
        UserRole.PROVIDER,
      );

      expect(bookingRepository.findByProvider).toHaveBeenCalledWith(providerId);

      expect(result).toEqual(bookings);
    });

    it('should throw BadRequestException when user ID is invalid', async () => {
      await expect(
        service.findByUserRole('invalid-id', UserRole.CUSTOMER),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.findByCustomer).not.toHaveBeenCalled();
      expect(bookingRepository.findByProvider).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException for unsupported role', async () => {
      await expect(
        service.findByUserRole(customerId, UserRole.ADMIN),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return empty array when customer has no bookings', async () => {
      bookingRepository.findByCustomer.mockResolvedValue([]);

      const result = await service.findByUserRole(
        customerId,
        UserRole.CUSTOMER,
      );

      expect(result).toEqual([]);
    });

    it('should return empty array when provider has no bookings', async () => {
      bookingRepository.findByProvider.mockResolvedValue([]);

      const result = await service.findByUserRole(
        providerId,
        UserRole.PROVIDER,
      );

      expect(result).toEqual([]);
    });
  });

  // ==========================================
  // FIND BOOKING BY USER
  // ==========================================

  describe('findBookingByUser', () => {
    it('should return booking for its customer', async () => {
      const booking = makeBooking();

      bookingRepository.findById.mockResolvedValue(booking);

      const result = await service.findBookingByUser(
        bookingId,
        customerId,
        UserRole.CUSTOMER,
      );

      expect(bookingRepository.findById).toHaveBeenCalledWith(bookingId);
      expect(result).toEqual(booking);
    });

    it('should return booking for its provider', async () => {
      const booking = makeBooking();

      bookingRepository.findById.mockResolvedValue(booking);

      const result = await service.findBookingByUser(
        bookingId,
        providerId,
        UserRole.PROVIDER,
      );

      expect(result).toEqual(booking);
    });

    it('should throw BadRequestException when booking ID is invalid', async () => {
      await expect(
        service.findBookingByUser('invalid-id', customerId, UserRole.CUSTOMER),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.findById).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when user ID is invalid', async () => {
      await expect(
        service.findBookingByUser(bookingId, 'invalid-id', UserRole.CUSTOMER),
      ).rejects.toThrow(BadRequestException);

      expect(bookingRepository.findById).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when booking does not exist', async () => {
      bookingRepository.findById.mockResolvedValue(null);

      await expect(
        service.findBookingByUser(bookingId, customerId, UserRole.CUSTOMER),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when customer does not own booking', async () => {
      await expect(
        service.findBookingByUser(bookingId, anotherUserId, UserRole.CUSTOMER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException when provider does not own booking', async () => {
      await expect(
        service.findBookingByUser(bookingId, anotherUserId, UserRole.PROVIDER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException for unsupported role', async () => {
      await expect(
        service.findBookingByUser(bookingId, customerId, UserRole.ADMIN),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
