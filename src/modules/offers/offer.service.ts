import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { Types } from 'mongoose';
import { OfferCloseReason, OfferStatus, UserRole } from '../../common/index.js';
import {
  Offer,
  OfferRepository,
  ProviderOfferQuotaRepository,
  ServiceRequest,
  ServiceRequestStatus,
} from '../../models/index.js';
import { CreateOfferDto } from './dto/create-offer.dto.js';
import { BookingService } from '../booking/booking.service.js';

@Injectable()
export class OfferService {
  private readonly OFFER_EXPIRATION_HOURS = 48;

  constructor(
    @InjectConnection()
    private readonly connection: Connection,

    @InjectModel(ServiceRequest.name)
    private readonly serviceRequestModel: Model<ServiceRequest>,
    private readonly offerRepository: OfferRepository,
    private readonly quotaRepository: ProviderOfferQuotaRepository,
    private readonly bookingService: BookingService,
  ) {}

  private async executeTransaction<T>(
    callback: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();

    try {
      let result: T;

      await session.withTransaction(async () => {
        result = await callback(session);
      });

      return result!;
    } finally {
      await session.endSession();
    }
  }

  private validateObjectId(id: string, fieldName = 'ID') {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${fieldName}.`);
    }
  }

  private async getServiceRequest(
    serviceRequestId: string,
    session?: ClientSession,
  ) {
    const request = await this.serviceRequestModel
      .findById(serviceRequestId)
      .session(session ?? null)
      .exec();

    if (!request) {
      throw new NotFoundException('Service request was not found.');
    }

    return request;
  }

  private ensureRequestIsPending(request: ServiceRequest) {
    if (request.status !== ServiceRequestStatus.PENDING) {
      throw new ConflictException(
        'This service request is no longer accepting offers.',
      );
    }
  }

  private ensureOfferIsPending(offer: Offer) {
    if (offer.status !== OfferStatus.PENDING) {
      throw new ConflictException('This offer is no longer pending.');
    }

    if (offer.expiresAt <= new Date()) {
      throw new ConflictException('This offer has expired.');
    }
  }

  private async releaseProviderSlots(
    providerIds: string[],
    session: ClientSession,
  ) {
    for (const providerId of providerIds) {
      await this.quotaRepository.releaseSlotAtomically(providerId, session);
    }
  }

  // --------------------------------------------------
  // CREATE OFFER
  // --------------------------------------------------

  async create(providerId: string, dto: CreateOfferDto) {
    this.validateObjectId(providerId, 'Provider ID');
    this.validateObjectId(dto.serviceRequest, 'Service Request ID');

    if (
      !Number.isInteger(dto.proposedPricePiastres) ||
      dto.proposedPricePiastres <= 0
    ) {
      throw new BadRequestException(
        'Proposed price must be a positive integer.',
      );
    }

    // Validate appointment date and time format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    const timeRegex = /^\d{2}:\d{2}$/;

    if (!dateRegex.test(dto.appointmentDate)) {
      throw new BadRequestException(
        'appointmentDate must be in YYYY-MM-DD format',
      );
    }

    if (!timeRegex.test(dto.appointmentTime)) {
      throw new BadRequestException(
        'appointmentTime must be in HH:mm format',
      );
    }

    if (!dto.description || dto.description.trim() === '') {
      throw new BadRequestException('description is required');
    }

    return this.executeTransaction(async (session) => {
      const request = await this.getServiceRequest(dto.serviceRequest, session);

      this.ensureRequestIsPending(request);

      if (request.customer.toString() === providerId) {
        throw new ForbiddenException(
          'You cannot submit an offer to your own service request.',
        );
      }

      if (
        !Number.isFinite(request.aiEstimatedMinPiastres) ||
        !Number.isFinite(request.aiEstimatedMaxPiastres) ||
        request.aiEstimatedMinPiastres <= 0 ||
        request.aiEstimatedMaxPiastres < request.aiEstimatedMinPiastres
      ) {
        throw new BadRequestException(
          'The AI estimated price range is invalid.',
        );
      }

      if (
        dto.proposedPricePiastres < request.aiEstimatedMinPiastres ||
        dto.proposedPricePiastres > request.aiEstimatedMaxPiastres
      ) {
        throw new BadRequestException(
          'Proposed price must be within the AI estimated price range.',
        );
      }

      // Validate appointment date is within customer's preferred date range
      const appointmentDate = new Date(dto.appointmentDate);
      const preferredStartDate = new Date(request.preferredDate.startDate);
      const preferredEndDate = new Date(request.preferredDate.endDate);

      if (
        appointmentDate < preferredStartDate ||
        appointmentDate > preferredEndDate
      ) {
        throw new BadRequestException(
          `Appointment date must be between ${request.preferredDate.startDate} and ${request.preferredDate.endDate}`,
        );
      }

      // Validate appointment time is within customer's preferred time range
      const [appointmentHour, appointmentMinute] = dto.appointmentTime
        .split(':')
        .map(Number);
      const [preferredStartHour, preferredStartMinute] = request.preferredTime.startTime
        .split(':')
        .map(Number);
      const [preferredEndHour, preferredEndMinute] = request.preferredTime.endTime
        .split(':')
        .map(Number);

      const appointmentMinutes = appointmentHour * 60 + appointmentMinute;
      const preferredStartMinutes = preferredStartHour * 60 + preferredStartMinute;
      const preferredEndMinutes = preferredEndHour * 60 + preferredEndMinute;

      if (
        appointmentMinutes < preferredStartMinutes ||
        appointmentMinutes > preferredEndMinutes
      ) {
        throw new BadRequestException(
          `Appointment time must be between ${request.preferredTime.startTime} and ${request.preferredTime.endTime}`,
        );
      }

      const existingOffer =
        await this.offerRepository.findByProviderAndServiceRequest(
          providerId,
          dto.serviceRequest,
          session,
        );

      if (existingOffer?.status === OfferStatus.PENDING) {
        throw new ConflictException(
          'You already have a pending offer for this request.',
        );
      }

      // Initialize quota if this is the provider's first offer.
      await this.quotaRepository.createForNewProvider(providerId, session);

      // Check actual pending offers against stored quota.
      const actualPendingCount =
        await this.offerRepository.countPendingByProvider(providerId, session);

      const quota = await this.quotaRepository.findByProvider(
        providerId,
        session,
      );

      if (!quota) {
        throw new NotFoundException('Provider quota record was not found.');
      }

      if (quota.pendingOffersCount !== actualPendingCount) {
        throw new ConflictException(
          'Provider offer quota is inconsistent. Please contact support.',
        );
      }

      await this.quotaRepository.acquireSlotAtomically(providerId, session);

      const expiresAt = new Date(
        Date.now() + this.OFFER_EXPIRATION_HOURS * 60 * 60 * 1000,
      );

      try {
        const offer = await this.offerRepository.create(
          {
            provider: new Types.ObjectId(providerId),
            serviceRequest: new Types.ObjectId(dto.serviceRequest),
            proposedPricePiastres: dto.proposedPricePiastres,
            appointmentDate: dto.appointmentDate,
            appointmentTime: dto.appointmentTime,
            description: dto.description,
            status: OfferStatus.PENDING,
            expiresAt,
          },
          session,
        );

        return offer;
      } catch (error: any) {
        if (error?.code === 11000) {
          throw new ConflictException(
            'A pending offer already exists for this provider and request.',
          );
        }

        throw error;
      }
    });
  }

  // --------------------------------------------------
  // GET PROVIDER OFFERS
  // --------------------------------------------------

  async findByProvider(providerId: string) {
    this.validateObjectId(providerId, 'Provider ID');

    return this.offerRepository.findByProvider(providerId);
  }

  // --------------------------------------------------
  // GET OFFERS BY SERVICE REQUEST
  // --------------------------------------------------

  async findByServiceRequest(
    serviceRequestId: string,
    userId: string,
    userRole: UserRole,
  ) {
    this.validateObjectId(serviceRequestId, 'Service Request ID');
    this.validateObjectId(userId, 'User ID');

    const request = await this.getServiceRequest(serviceRequestId);

    if (userRole === UserRole.CUSTOMER) {
      const requestCustomerId = (request.customer as any)?._id
        ? (request.customer as any)._id.toString()
        : request.customer.toString();

      if (requestCustomerId !== userId.toString()) {
        throw new ForbiddenException(
          'You are not allowed to view offers for this request.',
        );
      }

      return this.offerRepository.findManyByServiceRequest(serviceRequestId);
    }

    if (userRole === UserRole.PROVIDER) {
      if (request.status !== ServiceRequestStatus.PENDING) {
        throw new ConflictException(
          'This request is no longer accepting offers.',
        );
      }

      const ownOffer =
        await this.offerRepository.findByProviderAndServiceRequest(
          userId,
          serviceRequestId,
        );

      // Never expose other providers' offers or prices.
      return ownOffer ? [ownOffer] : [];
    }

    throw new ForbiddenException('You are not allowed to view these offers.');
  }

  // --------------------------------------------------
  // ACCEPT OFFER
  // --------------------------------------------------

  async acceptOffer(offerId: string, customerId: string) {
    this.validateObjectId(offerId, 'Offer ID');
    this.validateObjectId(customerId, 'Customer ID');

    return this.executeTransaction(async (session) => {
      const offer = await this.offerRepository.findById(offerId, session);

      if (!offer) {
        throw new NotFoundException('Offer was not found.');
      }

      this.ensureOfferIsPending(offer);

      const request = await this.getServiceRequest(
        offer.serviceRequest.toString(),
        session,
      );

      const requestCustomerId = (request.customer as any)?._id
        ? (request.customer as any)._id.toString()
        : request.customer.toString();

      if (requestCustomerId !== customerId.toString()) {
        throw new ForbiddenException(
          'Only the request owner can accept this offer.',
        );
      }

      this.ensureRequestIsPending(request);

      const pendingOffers =
        await this.offerRepository.findPendingByServiceRequest(
          request._id.toString(),
          session,
        );

      // Atomically reserve the request for this customer.
      const updatedRequest = await this.serviceRequestModel.findOneAndUpdate(
        {
          _id: request._id,
          customer: new Types.ObjectId(customerId),
          status: ServiceRequestStatus.PENDING,
        },
        {
          $set: {
            status: ServiceRequestStatus.BOOKED,
          },
        },
        {
          new: true,
          session,
        },
      );

      if (!updatedRequest) {
        throw new ConflictException(
          'This service request has already been booked or changed.',
        );
      }

      // Atomically accept only if the offer is still pending and valid.
      const acceptedOffer = await this.offerRepository.updateOne(
        {
          _id: offer._id,
          status: OfferStatus.PENDING,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            status: OfferStatus.ACCEPTED,
          },
          $unset: {
            closeReason: 1,
          },
        },
        session,
      );

      if (!acceptedOffer) {
        throw new ConflictException('This offer is no longer available.');
      }

      const booking = await this.bookingService.create(
        {
          offerId: offer._id,
          serviceRequestId: request._id,
          customerId: request.customer,
          providerId: offer.provider,
          agreedPricePiastres: offer.proposedPricePiastres,
          appointmentDate: offer.appointmentDate,
          appointmentTime: offer.appointmentTime,
        },
        session,
      );

      // Reject all other pending offers for this request.
      await this.offerRepository.updateMany(
        {
          serviceRequest: request._id,
          _id: { $ne: offer._id },
          status: OfferStatus.PENDING,
        },
        {
          $set: {
            status: OfferStatus.REJECTED,
            closeReason: OfferCloseReason.REQUEST_BOOKED,
          },
        },
        session,
      );

      // Every pending offer has now left PENDING status.
      // Release one quota slot for each of them.
      const providerIds = pendingOffers.map((pendingOffer) =>
        pendingOffer.provider.toString(),
      );

      await this.releaseProviderSlots(providerIds, session);

      return {
        message: 'Offer accepted successfully.',
        offer: acceptedOffer,
        serviceRequest: updatedRequest,
        rejectedOffersCount: Math.max(0, pendingOffers.length - 1),
        booking,
        bookingNote:
          'Booking creation will be integrated after reviewing BookingService.',
      };
    });
  }

  // --------------------------------------------------
  // REJECT OFFER
  // --------------------------------------------------

  async rejectOffer(offerId: string, customerId: string) {
    this.validateObjectId(offerId, 'Offer ID');
    this.validateObjectId(customerId, 'Customer ID');

    return this.executeTransaction(async (session) => {
      const offer = await this.offerRepository.findById(offerId, session);

      if (!offer) {
        throw new NotFoundException('Offer was not found.');
      }

      this.ensureOfferIsPending(offer);

      const request = await this.getServiceRequest(
        offer.serviceRequest.toString(),
        session,
      );

      const requestCustomerId = (request.customer as any)?._id
        ? (request.customer as any)._id.toString()
        : request.customer.toString();

      if (requestCustomerId !== customerId.toString()) {
        throw new ForbiddenException(
          'Only the request owner can reject this offer.',
        );
      }

      this.ensureRequestIsPending(request);

      const rejectedOffer = await this.offerRepository.updateOne(
        {
          _id: offer._id,
          status: OfferStatus.PENDING,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            status: OfferStatus.REJECTED,
            closeReason: OfferCloseReason.OFFER_REJECTED,
          },
        },
        session,
      );

      if (!rejectedOffer) {
        throw new ConflictException('This offer is no longer available.');
      }

      await this.quotaRepository.releaseSlotAtomically(
        offer.provider.toString(),
        session,
      );

      return {
        message: 'Offer rejected successfully.',
        offer: rejectedOffer,
      };
    });
  }

  // --------------------------------------------------
  // WITHDRAW OFFER
  // --------------------------------------------------

  async withdrawOffer(offerId: string, providerId: string) {
    this.validateObjectId(offerId, 'Offer ID');
    this.validateObjectId(providerId, 'Provider ID');

    return this.executeTransaction(async (session) => {
      const offer = await this.offerRepository.findById(offerId, session);

      if (!offer) {
        throw new NotFoundException('Offer was not found.');
      }

      if (offer.provider.toString() !== providerId) {
        throw new ForbiddenException('You can only withdraw your own offer.');
      }

      this.ensureOfferIsPending(offer);

      const request = await this.getServiceRequest(
        offer.serviceRequest.toString(),
        session,
      );

      this.ensureRequestIsPending(request);

      const withdrawnOffer = await this.offerRepository.updateOne(
        {
          _id: offer._id,
          provider: new Types.ObjectId(providerId),
          status: OfferStatus.PENDING,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            status: OfferStatus.WITHDRAWN,
            closeReason: OfferCloseReason.OFFER_WITHDRAWN,
          },
        },
        session,
      );

      if (!withdrawnOffer) {
        throw new ConflictException('This offer is no longer available.');
      }

      await this.quotaRepository.releaseSlotAtomically(providerId, session);

      return {
        message: 'Offer withdrawn successfully.',
        offer: withdrawnOffer,
      };
    });
  }

  // --------------------------------------------------
  // EXPIRE OFFERS FOR A SERVICE REQUEST
  // --------------------------------------------------

  async expireOffersForRequest(serviceRequestId: string) {
    this.validateObjectId(serviceRequestId, 'Service Request ID');

    return this.executeTransaction(async (session) => {
      const pendingOffers =
        await this.offerRepository.findPendingByServiceRequest(
          serviceRequestId,
          session,
        );

      if (pendingOffers.length === 0) {
        return {
          message: 'No pending offers to expire.',
          expiredCount: 0,
        };
      }

      const now = new Date();

      const expiredOffers = await this.offerRepository.findExpiredPendingOffers(
        now,
        session,
      );

      const requestExpiredOffers = expiredOffers.filter(
        (offer) => offer.serviceRequest.toString() === serviceRequestId,
      );

      if (requestExpiredOffers.length === 0) {
        return {
          message: 'No expired offers for this request.',
          expiredCount: 0,
        };
      }

      await this.offerRepository.updateMany(
        {
          _id: {
            $in: requestExpiredOffers.map((offer) => offer._id),
          },
          status: OfferStatus.PENDING,
          expiresAt: { $lte: now },
        },
        {
          $set: {
            status: OfferStatus.EXPIRED,
            closeReason: OfferCloseReason.EXPIRED,
          },
        },
        session,
      );

      await this.releaseProviderSlots(
        requestExpiredOffers.map((offer) => offer.provider.toString()),
        session,
      );

      return {
        message: 'Expired offers updated successfully.',
        expiredCount: requestExpiredOffers.length,
      };
    });
  }

  // --------------------------------------------------
  // EXPIRE ALL OVERDUE OFFERS
  // --------------------------------------------------

  async checkAndExpireOverdue() {
    return this.executeTransaction(async (session) => {
      const now = new Date();

      const expiredOffers = await this.offerRepository.findExpiredPendingOffers(
        now,
        session,
      );

      if (expiredOffers.length === 0) {
        return {
          message: 'No overdue offers found.',
          expiredCount: 0,
        };
      }

      await this.offerRepository.updateMany(
        {
          _id: {
            $in: expiredOffers.map((offer) => offer._id),
          },
          status: OfferStatus.PENDING,
          expiresAt: { $lte: now },
        },
        {
          $set: {
            status: OfferStatus.EXPIRED,
            closeReason: OfferCloseReason.EXPIRED,
          },
        },
        session,
      );

      await this.releaseProviderSlots(
        expiredOffers.map((offer) => offer.provider.toString()),
        session,
      );

      return {
        message: 'Overdue offers expired successfully.',
        expiredCount: expiredOffers.length,
      };
    });
  }

  // --------------------------------------------------
  // GET PENDING OFFERS COUNT
  // --------------------------------------------------

  async getPendingCountByProvider(providerId: string) {
    this.validateObjectId(providerId, 'Provider ID');

    return this.offerRepository.countPendingByProvider(providerId);
  }

  // --------------------------------------------------
  // GET AVAILABLE SERVICE REQUESTS FOR PROVIDER
  // --------------------------------------------------

  async findAvailableRequests(providerId: string) {
    this.validateObjectId(providerId, 'Provider ID');

    return this.offerRepository.findAvailableServiceRequests(providerId);
  }
}
