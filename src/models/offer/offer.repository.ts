import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { OfferStatus } from '../../common/index.js';
import { Offer } from './offer.schema.js';

@Injectable()
export class OfferRepository {
  constructor(
    @InjectModel(Offer.name)
    private readonly offerModel: Model<Offer>,
  ) {}

  async create(data: Partial<Offer>, session?: ClientSession): Promise<Offer> {
    const offer = new this.offerModel(data);

    return offer.save({ session });
  }

  async findById(id: string, session?: ClientSession) {
    return this.offerModel
      .findById(id)
      .session(session ?? null)
      .exec();
  }

  async findByProvider(providerId: string, session?: ClientSession) {
    return this.offerModel
      .find({ provider: providerId })
      .sort({ createdAt: -1 })
      .session(session ?? null)
      .populate({
        path: 'serviceRequest',
        select: 'title description location preferredDate preferredTime status images',
      })
      .exec();
  }

  async findManyByServiceRequest(
    serviceRequestId: string,
    session?: ClientSession,
  ) {
    return this.offerModel
      .find({ serviceRequest: serviceRequestId })
      .sort({ createdAt: -1 })
      .session(session ?? null)
      .populate({
        path: 'serviceRequest',
        select: 'title description location preferredDate preferredTime status images',
      })
      .populate({
        path: 'provider',
        select: 'firstName lastName profileImage ratingAvg ratingCount',
      })
      .exec();
  }

  async findByProviderAndServiceRequest(
    providerId: string,
    serviceRequestId: string,
    session?: ClientSession,
  ) {
    return this.offerModel
      .findOne({
        provider: providerId,
        serviceRequest: serviceRequestId,
      })
      .session(session ?? null)
      .populate({
        path: 'serviceRequest',
        select: 'title description location preferredDate preferredTime status images',
      })
      .exec();
  }

  async findPendingByProvider(providerId: string, session?: ClientSession) {
    return this.offerModel
      .find({
        provider: providerId,
        status: OfferStatus.PENDING,
      })
      .session(session ?? null)
      .exec();
  }

  async countPendingByProvider(
    providerId: string,
    session?: ClientSession,
  ): Promise<number> {
    return this.offerModel
      .countDocuments({
        provider: providerId,
        status: OfferStatus.PENDING,
      })
      .session(session ?? null)
      .exec();
  }

  async findPendingByServiceRequest(
    serviceRequestId: string,
    session?: ClientSession,
  ) {
    return this.offerModel
      .find({
        serviceRequest: serviceRequestId,
        status: OfferStatus.PENDING,
      })
      .session(session ?? null)
      .exec();
  }

  async updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    session?: ClientSession,
  ) {
    return this.offerModel
      .findOneAndUpdate(filter, update, {
        new: true,
        runValidators: true,
        session,
      })
      .exec();
  }

  async updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    session?: ClientSession,
  ) {
    return this.offerModel
      .updateMany(filter, update, {
        runValidators: true,
        session,
      })
      .exec();
  }

  async findExpiredPendingOffers(now: Date, session?: ClientSession) {
    return this.offerModel
      .find({
        status: OfferStatus.PENDING,
        expiresAt: { $lte: now },
      })
      .session(session ?? null)
      .exec();
  }

  // Get available service requests for a provider (PENDING, not already offered on)
  async findAvailableServiceRequests(
    providerId: string,
    session?: ClientSession,
  ) {
    // Get all PENDING offers by this provider to exclude those service requests
    const providerOffers = await this.offerModel
      .find({ provider: providerId, status: OfferStatus.PENDING })
      .select('serviceRequest')
      .session(session ?? null)
      .exec();

    const offeredRequestIds = providerOffers.map((o) => o.serviceRequest);

    // Get all PENDING service requests not already offered by this provider
    const serviceRequestModel = this.offerModel.db.model('ServiceRequest');
    const requests = await serviceRequestModel
      .find({
        status: 'pending',
        _id: { $nin: offeredRequestIds },
      })
      .select(
        'title description customer category address location preferredDate preferredTime images aiEstimatedMinPiastres aiEstimatedMaxPiastres customerOfferPiastres',
      )
      .populate({
        path: 'category',
        select: 'name',
      })
      .populate({
        path: 'customer',
        select: 'firstName lastName',
      })
      .sort({ createdAt: -1 })
      .session(session ?? null)
      .lean()
      .exec();

    // Get offer counts for each request (only PENDING offers)
    const requestIds = requests.map((r) => r._id);
    const offerCounts = await this.offerModel
      .aggregate([
        {
          $match: {
            serviceRequest: { $in: requestIds.map((id) => new Types.ObjectId(id)) },
            status: OfferStatus.PENDING,
          },
        },
        {
          $group: { _id: '$serviceRequest', count: { $sum: 1 } },
        },
      ])
      .session(session ?? null)
      .exec();

    const offerCountMap = new Map(
      offerCounts.map((oc) => [oc._id.toString(), oc.count]),
    );

    return requests.map((request) => ({
      ...request,
      offersCount: offerCountMap.get(request._id.toString()) || 0,
    }));
  }
}
