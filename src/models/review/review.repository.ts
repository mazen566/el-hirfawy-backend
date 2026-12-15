import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type {
  ClientSession,
  Connection,
  HydratedDocument,
  PopulateOptions,
  QueryFilter,
} from 'mongoose';
import { Model, Types } from 'mongoose';
import { AbstractRepository } from '../abstract.repository.js';
import { Provider } from '../provider/provider.schema.js';
import { Review } from './review.schema.js';

export interface ProviderStats {
  avg: number;
  count: number;
}

export interface ReviewPageOptions {
  page?: number;
  limit?: number;
  // -1 = newest first (default), 1 = oldest first
  sortOrder?: 1 | -1;
  populate?: PopulateOptions[];
}

export type UserSummary = {
  _id: Types.ObjectId;
  firstName?: string;
  lastName?: string;
  service?: string | null;
};

// Shape returned by `findPaginated`: customer/provider are ObjectIds, or
// summaries when they were populated.
export type ReviewListItem = Omit<Review, 'customer' | 'provider'> & {
  customer: Types.ObjectId | UserSummary;
  provider: Types.ObjectId | UserSummary;
};

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

@Injectable()
export class ReviewRepository extends AbstractRepository<Review> {
  constructor(
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    @InjectConnection() private readonly connection: Connection,
  ) {
    super(reviewModel);
  }

  // Resolved lazily (at call time, not in the constructor) from the same
  // connection the Review model uses. `Provider` is registered as a
  // discriminator by UserMongoModule, so it must already exist by then.
  private get providerModel(): Model<Provider> {
    return this.connection.model<Provider>(Provider.name);
  }

  // ---------------------------------------------------------------------
  // Existing helpers (signatures kept, `session` added as optional)
  // ---------------------------------------------------------------------

  public async deleteById(id: Types.ObjectId, session?: ClientSession) {
    return this.reviewModel.deleteOne({ _id: id }, { session });
  }

  public async countAll(
    filter: QueryFilter<Review> = {},
    session?: ClientSession,
  ) {
    return this.reviewModel.countDocuments(filter, { session });
  }

  public async getProviderStats(
    providerId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<ProviderStats> {
    const aggregation = this.reviewModel.aggregate<ProviderStats>([
      { $match: { provider: providerId } },
      {
        $group: {
          _id: '$provider',
          avg: { $avg: '$rating' },
          count: { $sum: 1 },
        },
      },
    ]);

    if (session) aggregation.session(session);

    const [stats] = await aggregation;

    return stats
      ? { avg: stats.avg, count: stats.count }
      : { avg: 0, count: 0 };
  }

  // ---------------------------------------------------------------------
  // Transactional writes (the caller owns the session)
  // ---------------------------------------------------------------------

  public async createInSession(
    data: Partial<Review>,
    session: ClientSession,
  ): Promise<HydratedDocument<Review>> {
    return new this.reviewModel(data).save({ session });
  }

  public async updateByIdInSession(
    id: Types.ObjectId | string,
    changes: Pick<Partial<Review>, 'rating' | 'comment'>,
    session: ClientSession,
  ) {
    return this.reviewModel
      .findByIdAndUpdate(
        id,
        { $set: changes },
        { returnDocument: 'after', runValidators: true, session },
      )
      .lean<Review>();
  }

  // Returns the deleted review (or null) so the caller knows which provider
  // to recalculate.
  public async deleteByIdInSession(
    id: Types.ObjectId | string,
    session: ClientSession,
  ) {
    return this.reviewModel.findByIdAndDelete(id, { session }).lean<Review>();
  }

  // Writes the recalculated stats on the Provider (same session).
  // Returns false when no provider matched.
  public async applyProviderStats(
    providerId: Types.ObjectId,
    stats: ProviderStats,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.providerModel.updateOne(
      { _id: providerId },
      {
        $set: {
          ratingAvg: Math.round(stats.avg * 10) / 10,
          ratingCount: stats.count,
        },
      },
      { session },
    );

    return result.matchedCount > 0;
  }

  // ---------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------

  public async findById(id: Types.ObjectId | string, session?: ClientSession) {
    return this.reviewModel
      .findById(id)
      .session(session ?? null)
      .lean<Review>();
  }

  public async providerExists(
    providerId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<boolean> {
    const found = await this.providerModel
      .exists({ _id: providerId })
      .session(session ?? null);

    return found !== null;
  }

  // Stats stored on the Provider document.
  public async getStoredProviderStats(providerId: Types.ObjectId | string) {
    return this.providerModel
      .findById(providerId)
      .select('ratingAvg ratingCount')
      .lean<Pick<Provider, 'ratingAvg' | 'ratingCount'>>();
  }

  // Independent of AbstractRepository.getAll: never mutates the caller's
  // options and always sorts (createdAt, then _id as a tie-breaker) so pages
  // are stable.
  public async findPaginated(
    filter: QueryFilter<Review>,
    options: ReviewPageOptions = {},
  ): Promise<ReviewListItem[]> {
    const page = this.toPositiveInt(options.page, DEFAULT_PAGE);
    const limit = Math.min(
      this.toPositiveInt(options.limit, DEFAULT_LIMIT),
      MAX_LIMIT,
    );
    const order = options.sortOrder ?? -1;

    const query = this.reviewModel
      .find(filter)
      .sort({ createdAt: order, _id: order })
      .skip((page - 1) * limit)
      .limit(limit);

    if (options.populate?.length) query.populate(options.populate);

    return query.lean<ReviewListItem[]>();
  }

  private toPositiveInt(value: number | undefined, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
  }
}