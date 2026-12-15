import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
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
}
