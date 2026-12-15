import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type {
  ClientSession,
  Connection,
  PipelineStage,
  QueryFilter,
} from 'mongoose';
import { Model, Types } from 'mongoose';
import {
  PortfolioStatus,
  UserRole,
  VerificationStatus,
} from '../../common/index.js';
import { AbstractRepository } from '../abstract.repository.js';
import { User } from '../user/user.schema.js';
import {
  isDuplicateKeyError,
  normalizePage,
  PageOptions,
  PortfolioPage,
  toObjectId,
} from './portfolio.shared.js';
import { ProviderPortfolio } from './provider-portfolio.schema.js';

export interface VisiblePortfolioItem {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  provider: {
    _id: Types.ObjectId;
    firstName: string;
    lastName: string;
    service: string | null;
  };
}

export interface AdminPortfolioPageOptions extends PageOptions {
  status?: PortfolioStatus;
}

@Injectable()
export class ProviderPortfolioRepository extends AbstractRepository<ProviderPortfolio> {
  constructor(
    @InjectModel(ProviderPortfolio.name)
    private readonly portfolioModel: Model<ProviderPortfolio>,
    @InjectConnection() private readonly connection: Connection,
  ) {
    super(portfolioModel);
  }

  // Resolved lazily from the same connection (User is registered by
  // UserMongoModule). Avoids hard-coding the collection name.
  private get usersCollectionName(): string {
    return this.connection.model(User.name).collection.name;
  }

  // ---------------------------------------------------------------------
  // Writes
  // ---------------------------------------------------------------------

  // Creates the Portfolio on first use and always returns it.
  //
  // Inside a transaction a duplicate-key error aborts the transaction, so it
  // is NOT swallowed there: a concurrent first-create surfaces as a
  // retryable WriteConflict and the retry finds the existing document.
  // Outside a transaction the duplicate-key error is swallowed and the
  // document is re-read.
  public async ensureForProvider(
    providerId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio> {
    const provider = toObjectId(providerId);

    try {
      await this.portfolioModel.updateOne(
        { provider },
        {
          $setOnInsert: {
            status: PortfolioStatus.PENDING,
            contentVersion: 0,
          },
        },
        { upsert: true, session },
      );
    } catch (error) {
      if (session || !isDuplicateKeyError(error)) throw error;
    }

    const portfolio = await this.portfolioModel
      .findOne({ provider })
      .session(session ?? null)
      .lean<ProviderPortfolio>();

    if (!portfolio) {
      throw new Error('Portfolio could not be created');
    }

    return portfolio;
  }

  // Every content change: back to PENDING, clear review metadata, bump the
  // version. Returns false when the Portfolio does not exist.
  public async markContentChanged(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.portfolioModel.updateOne(
      { _id: toObjectId(portfolioId) },
      {
        $set: { status: PortfolioStatus.PENDING },
        $unset: { rejectionReason: '', reviewedAt: '', reviewedBy: '' },
        $inc: { contentVersion: 1 },
      },
      { session },
    );

    return result.matchedCount > 0;
  }

  // Conditional approve. Returns the updated document, or null when the
  // Portfolio is missing, not PENDING, or its contentVersion changed.
  public async markApproved(
    portfolioId: Types.ObjectId | string,
    expectedVersion: number,
    adminId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio | null> {
    return this.portfolioModel
      .findOneAndUpdate(
        {
          _id: toObjectId(portfolioId),
          status: PortfolioStatus.PENDING,
          contentVersion: expectedVersion,
        },
        {
          $set: {
            status: PortfolioStatus.APPROVED,
            reviewedAt: new Date(),
            reviewedBy: toObjectId(adminId),
          },
          $unset: { rejectionReason: '' },
        },
        { returnDocument: 'after', session },
      )
      .lean<ProviderPortfolio>();
  }

  // Conditional reject (same conditions as approve).
  public async markRejected(
    portfolioId: Types.ObjectId | string,
    expectedVersion: number,
    reason: string,
    adminId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio | null> {
    return this.portfolioModel
      .findOneAndUpdate(
        {
          _id: toObjectId(portfolioId),
          status: PortfolioStatus.PENDING,
          contentVersion: expectedVersion,
        },
        {
          $set: {
            status: PortfolioStatus.REJECTED,
            rejectionReason: reason,
            reviewedAt: new Date(),
            reviewedBy: toObjectId(adminId),
          },
        },
        { returnDocument: 'after', runValidators: true, session },
      )
      .lean<ProviderPortfolio>();
  }

  // Hard delete. Returns the deleted document (or null).
  public async deleteById(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio | null> {
    return this.portfolioModel
      .findOneAndDelete({ _id: toObjectId(portfolioId) }, { session })
      .lean<ProviderPortfolio>();
  }

  // ---------------------------------------------------------------------
  // Plain reads
  // ---------------------------------------------------------------------

  public async findByProvider(
    providerId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio | null> {
    return this.portfolioModel
      .findOne({ provider: toObjectId(providerId) })
      .session(session ?? null)
      .lean<ProviderPortfolio>();
  }

  public async findById(
    portfolioId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<ProviderPortfolio | null> {
    return this.portfolioModel
      .findById(toObjectId(portfolioId))
      .session(session ?? null)
      .lean<ProviderPortfolio>();
  }

  public async findAdminPage(
    options: AdminPortfolioPageOptions = {},
  ): Promise<PortfolioPage<ProviderPortfolio>> {
    const { page, limit, skip } = normalizePage(options);

    const filter: QueryFilter<ProviderPortfolio> = options.status
      ? { status: options.status }
      : {};

    const [items, total] = await Promise.all([
      this.portfolioModel
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean<ProviderPortfolio[]>(),
      this.portfolioModel.countDocuments(filter),
    ]);

    return { items, total, page, limit };
  }

  // ---------------------------------------------------------------------
  // Customer visibility (single definition, shared by every customer read)
  //
  // Visible = portfolio.status APPROVED AND provider.verificationStatus
  // APPROVED (checked at query time, never stored).
  // No $lookup on projects: projects are read through their own paginated
  // endpoints.
  // ---------------------------------------------------------------------

  private providerGateStages(): PipelineStage[] {
    return [
      {
        $lookup: {
          from: this.usersCollectionName,
          let: { providerId: '$provider' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$_id', '$$providerId'] },
                role: UserRole.PROVIDER,
                verificationStatus: VerificationStatus.APPROVED,
              },
            },
            {
              $project: { firstName: 1, lastName: 1, service: 1 },
            },
          ],
          as: 'providerInfo',
        },
      },
      { $unwind: '$providerInfo' },
    ];
  }

  private visibleProjection(): PipelineStage.Project {
    return {
      $project: {
        _id: 1,
        createdAt: 1,
        updatedAt: 1,
        provider: {
          _id: '$providerInfo._id',
          firstName: '$providerInfo.firstName',
          lastName: '$providerInfo.lastName',
          service: '$providerInfo.service',
        },
      },
    };
  }

  public async findVisiblePage(
    options: PageOptions = {},
  ): Promise<PortfolioPage<VisiblePortfolioItem>> {
    const { page, limit, skip } = normalizePage(options);

    const [result] = await this.portfolioModel.aggregate<{
      items: VisiblePortfolioItem[];
      total: { count: number }[];
    }>([
      { $match: { status: PortfolioStatus.APPROVED } },
      // Sorted before the lookup so the status/createdAt/_id index is used.
      { $sort: { createdAt: 1, _id: 1 } },
      ...this.providerGateStages(),
      {
        $facet: {
          items: [
            { $skip: skip },
            { $limit: limit },
            this.visibleProjection(),
          ],
          total: [{ $count: 'count' }],
        },
      },
    ]);

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
      page,
      limit,
    };
  }

  private async findVisibleOne(
    match: Record<string, unknown>,
  ): Promise<VisiblePortfolioItem | null> {
    const [item] = await this.portfolioModel.aggregate<VisiblePortfolioItem>([
      { $match: { status: PortfolioStatus.APPROVED, ...match } },
      ...this.providerGateStages(),
      { $limit: 1 },
      this.visibleProjection(),
    ]);

    return item ?? null;
  }

  public async findVisibleById(
    portfolioId: Types.ObjectId | string,
  ): Promise<VisiblePortfolioItem | null> {
    return this.findVisibleOne({ _id: toObjectId(portfolioId) });
  }

  public async findVisibleByProvider(
    providerId: Types.ObjectId | string,
  ): Promise<VisiblePortfolioItem | null> {
    return this.findVisibleOne({ provider: toObjectId(providerId) });
  }
}