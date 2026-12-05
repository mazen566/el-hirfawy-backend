import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { ProviderOfferQuota } from './provider-offer-quota.schema.js';

@Injectable()
export class ProviderOfferQuotaRepository {
  private readonly MAX_PENDING_OFFERS = 4;

  constructor(
    @InjectModel(ProviderOfferQuota.name)
    private readonly quotaModel: Model<ProviderOfferQuota>,
  ) {}

  async findByProvider(providerId: string, session?: ClientSession) {
    return this.quotaModel
      .findOne({ provider: providerId })
      .session(session ?? null)
      .exec();
  }

  async createForNewProvider(providerId: string, session?: ClientSession) {
    const quota = await this.quotaModel
      .findOneAndUpdate(
        { provider: providerId },
        {
          $setOnInsert: {
            provider: providerId,
            pendingOffersCount: 0,
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        },
      )
      .exec();

    if (!quota) {
      throw new InternalServerErrorException(
        'Could not initialize provider offer quota.',
      );
    }

    return quota;
  }

  async acquireSlotAtomically(providerId: string, session: ClientSession) {
    const quota = await this.quotaModel
      .findOneAndUpdate(
        {
          provider: providerId,
          pendingOffersCount: {
            $lt: this.MAX_PENDING_OFFERS,
          },
        },
        {
          $inc: {
            pendingOffersCount: 1,
          },
        },
        {
          new: true,
          session,
        },
      )
      .exec();

    if (quota) {
      return quota;
    }

    const existingQuota = await this.findByProvider(providerId, session);

    if (!existingQuota) {
      throw new NotFoundException('Provider quota record was not found.');
    }

    throw new ConflictException(
      `Provider can have a maximum of ${this.MAX_PENDING_OFFERS} pending offers.`,
    );
  }

  async releaseSlotAtomically(providerId: string, session: ClientSession) {
    const quota = await this.quotaModel
      .findOneAndUpdate(
        {
          provider: providerId,
          pendingOffersCount: { $gt: 0 },
        },
        {
          $inc: {
            pendingOffersCount: -1,
          },
        },
        {
          new: true,
          session,
        },
      )
      .exec();

    if (quota) {
      return quota;
    }

    const existingQuota = await this.findByProvider(providerId, session);

    if (!existingQuota) {
      throw new NotFoundException('Provider quota record was not found.');
    }

    throw new ConflictException(
      'Provider quota is already zero. Quota data may be inconsistent.',
    );
  }
}
