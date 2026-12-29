import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';
import { CloudinaryService } from '../../common/helpers/cloudinary.service.js';
import { BookingStatus, UserRole } from '../../common/index.js';
import { BookingRepository, ProviderRepository } from '../../models/index.js';

const PLATFORM_FEE_RATE = 0.15;

const isValidAmount = (value: number): boolean =>
  Number.isFinite(value) &&
  value > 0 &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;

const BEFORE_IMAGES_FOLDER = 'el-hirfawy/booking/provider-before-images';
const AFTER_IMAGES_FOLDER = 'el-hirfawy/booking/provider-after-images';

@Injectable()
export class BookingService {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly providerRepository: ProviderRepository,
    private readonly cloudinaryService: CloudinaryService,
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  // Called internally when a customer accepts an offer.
  // Called internally when a customer accepts an offer.
  async create(
    data: {
      offerId: Types.ObjectId;
      serviceRequestId: Types.ObjectId;
      customerId: Types.ObjectId;
      providerId: Types.ObjectId;
      agreedPrice: number;
      appointmentDate: string;
      appointmentTime: string;
    },
    session?: ClientSession,
  ) {
    if (!this.isValidAmount(data.agreedPrice)) {
      throw new BadRequestException('Invalid agreed price.');
    }

    // Validate appointment date and time format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    const timeRegex = /^\d{2}:\d{2}$/;

    if (!dateRegex.test(data.appointmentDate)) {
      throw new BadRequestException(
        'appointmentDate must be in YYYY-MM-DD format',
      );
    }

    if (!timeRegex.test(data.appointmentTime)) {
      throw new BadRequestException('appointmentTime must be in HH:mm format');
    }

    // Calculate platform fee in EGP (2 decimal places)
    const fee = Math.round(data.agreedPrice * PLATFORM_FEE_RATE * 100) / 100;

    return this.bookingRepository.create(
      {
        ...data,
        platformFeeRate: PLATFORM_FEE_RATE,
        platformFeeAmount: fee,
        status: BookingStatus.CONFIRMED,
      },
      session,
    );
  }

  private isValidAmount(value: number): boolean {
    return (
      Number.isFinite(value) &&
      value > 0 &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-8
    );
  }

  private validateObjectId(id: string, field: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${field}`);
    }
  }

  // Provider starts the service.
  async startBooking(bookingId: string, providerId: string) {
    this.validateObjectId(bookingId, 'Booking ID');
    this.validateObjectId(providerId, 'Provider ID');

    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    console.log({
      bookingId: booking._id.toString(),
      bookingProviderId: booking.providerId.toString(),
      loggedProviderId: providerId,
      bookingStatus: booking.status,
      expectedStatus: BookingStatus.CONFIRMED,
    });

    if (booking.providerId.toString() !== providerId) {
      throw new ForbiddenException(
        'Only the assigned provider can start this booking.',
      );
    }

    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(
        `Cannot start booking. Current status: ${booking.status}`,
      );
    }

    // Require at least one before image
    if (
      !booking.providerBeforeImages ||
      booking.providerBeforeImages.length === 0
    ) {
      throw new ConflictException(
        'At least one before image is required to start the booking.',
      );
    }

    const updated = await this.bookingRepository.findOneAndUpdate(
      {
        _id: new Types.ObjectId(bookingId),
        providerId: new Types.ObjectId(providerId),
        status: BookingStatus.CONFIRMED,
      },
      {
        $set: { status: BookingStatus.IN_PROGRESS },
      },
    );

    if (!updated) {
      throw new ConflictException(
        'Booking update failed. Check booking ID, provider ID, and status.',
      );
    }

    return updated;
  }

  // Upload provider before images
  async uploadBeforeImage(
    bookingId: string,
    providerId: string,
    file: Express.Multer.File,
  ) {
    this.validateObjectId(bookingId, 'Booking ID');
    this.validateObjectId(providerId, 'Provider ID');

    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    const session = await this.connection.startSession();

    try {
      let result: any = null;

      await session.withTransaction(async () => {
        const booking = await this.bookingRepository.findById(
          bookingId,
          session,
        );

        if (!booking) {
          throw new NotFoundException('Booking not found');
        }

        if (booking.providerId.toString() !== providerId) {
          throw new ForbiddenException(
            'Only the assigned provider can upload before images.',
          );
        }

        if (booking.status !== BookingStatus.CONFIRMED) {
          throw new ConflictException(
            'Before images can only be uploaded while booking is CONFIRMED',
          );
        }

        // Upload to Cloudinary
        const uploadResult = await this.cloudinaryService.uploadImage(
          file,
          BEFORE_IMAGES_FOLDER,
        );

        // Add to booking
        const updated = await this.bookingRepository.findOneAndUpdate(
          {
            _id: bookingId,
            status: BookingStatus.CONFIRMED,
          },
          {
            $push: { providerBeforeImages: uploadResult.secure_url },
          },
          { session, returnDocument: 'after' },
        );

        if (!updated) {
          // Cleanup Cloudinary on MongoDB failure
          await this.cloudinaryService.deleteImage(uploadResult.public_id);
          throw new ConflictException(
            'Failed to save before image. Please try again.',
          );
        }

        result = updated;
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  // Upload provider after images
  async uploadAfterImage(
    bookingId: string,
    providerId: string,
    file: Express.Multer.File,
  ) {
    this.validateObjectId(bookingId, 'Booking ID');
    this.validateObjectId(providerId, 'Provider ID');

    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    const session = await this.connection.startSession();

    try {
      let result: any = null;

      await session.withTransaction(async () => {
        const booking = await this.bookingRepository.findById(
          bookingId,
          session,
        );

        if (!booking) {
          throw new NotFoundException('Booking not found');
        }

        if (booking.providerId.toString() !== providerId) {
          throw new ForbiddenException(
            'Only the assigned provider can upload after images.',
          );
        }

        if (booking.status !== BookingStatus.IN_PROGRESS) {
          throw new ConflictException(
            'After images can only be uploaded while booking is IN_PROGRESS',
          );
        }

        // Upload to Cloudinary
        const uploadResult = await this.cloudinaryService.uploadImage(
          file,
          AFTER_IMAGES_FOLDER,
        );

        // Add to booking
        const updated = await this.bookingRepository.findOneAndUpdate(
          {
            _id: bookingId,
            status: BookingStatus.IN_PROGRESS,
          },
          {
            $push: { providerAfterImages: uploadResult.secure_url },
          },
          { session, returnDocument: 'after' },
        );

        if (!updated) {
          // Cleanup Cloudinary on MongoDB failure
          await this.cloudinaryService.deleteImage(uploadResult.public_id);
          throw new ConflictException(
            'Failed to save after image. Please try again.',
          );
        }

        result = updated;
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  // Customer and Provider independently confirm completion.
  async confirmCompletion(bookingId: string, userId: string) {
    this.validateObjectId(bookingId, 'Booking ID');
    this.validateObjectId(userId, 'User ID');

    const session = await this.connection.startSession();

    try {
      let result: any = null;

      await session.withTransaction(async () => {
        const booking = await this.bookingRepository.findById(
          bookingId,
          session,
        );

        if (!booking) {
          throw new NotFoundException('Booking not found');
        }

        const isCustomer = booking.customerId.toString() === userId;
        const isProvider = booking.providerId.toString() === userId;

        if (!isCustomer && !isProvider) {
          throw new ForbiddenException('You are not assigned to this booking.');
        }

        if (booking.status !== BookingStatus.IN_PROGRESS) {
          throw new ConflictException(
            `Cannot confirm completion with status: ${booking.status}`,
          );
        }

        if (isCustomer && booking.customerConfirmedAt) {
          throw new ConflictException(
            'Customer has already confirmed completion.',
          );
        }

        if (isProvider && booking.providerConfirmedAt) {
          throw new ConflictException(
            'Provider has already confirmed completion.',
          );
        }

        // Require at least one after image when PROVIDER confirms completion
        if (isProvider) {
          if (
            !booking.providerAfterImages ||
            booking.providerAfterImages.length === 0
          ) {
            throw new ConflictException(
              'At least one after image is required for provider to confirm completion.',
            );
          }
        }

        const otherPartyConfirmed = isCustomer
          ? booking.providerConfirmedAt
          : booking.customerConfirmedAt;

        const update: Record<string, unknown> = {
          [isCustomer ? 'customerConfirmedAt' : 'providerConfirmedAt']:
            new Date(),
        };

        if (otherPartyConfirmed) {
          update.status = BookingStatus.COMPLETED;
        }

        const updated = await this.bookingRepository.findOneAndUpdate(
          {
            _id: bookingId,
            status: BookingStatus.IN_PROGRESS,
            ...(isCustomer
              ? { customerConfirmedAt: null }
              : { providerConfirmedAt: null }),
          },
          { $set: update },
          { session },
        );

        if (!updated) {
          throw new ConflictException(
            'Confirmation could not be saved. Please try again.',
          );
        }

        if (otherPartyConfirmed) {
          const providerUpdated =
            await this.providerRepository.incrementCompletedServices(
              booking.providerId,
              booking.agreedPrice,
              session,
            );

          if (!providerUpdated) {
            throw new NotFoundException('Provider not found');
          }
        }

        result = updated;
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  // Get bookings belonging to the authenticated user.
  async findByUserRole(userId: string, role: UserRole) {
    this.validateObjectId(userId, 'User ID');

    if (role === UserRole.CUSTOMER) {
      return this.bookingRepository.findByCustomer(userId);
    }

    if (role === UserRole.PROVIDER) {
      return this.bookingRepository.findByProvider(userId);
    }

    throw new ForbiddenException('You are not allowed to view these bookings.');
  }

  // Get one booking after checking ownership.
  async findBookingByUser(bookingId: string, userId: string, role: UserRole) {
    this.validateObjectId(bookingId, 'Booking ID');
    this.validateObjectId(userId, 'User ID');

    const booking = await this.bookingRepository.findById(bookingId);

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const isOwner =
      (role === UserRole.CUSTOMER &&
        booking.customerId.toString() === userId) ||
      (role === UserRole.PROVIDER && booking.providerId.toString() === userId);

    if (!isOwner) {
      throw new ForbiddenException(
        'You are not authorized to access this booking.',
      );
    }

    return booking;
  }
}
