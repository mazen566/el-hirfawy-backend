import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { AnyBulkWriteOperation, ClientSession, QueryFilter } from 'mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  CleanupJobReason,
  CleanupJobStatus,
} from '../../common/enums/portfolio.enums.js';
import { AbstractRepository } from '../abstract.repository.js';
import {
  BULK_BATCH_SIZE,
  chunk,
  normalizePage,
  PageOptions,
  PortfolioPage,
  toObjectId,
} from './portfolio.shared.js';
import { PortfolioCleanupJob } from './portfolio-cleanup-job.schema.js';

export interface EnqueueOptions {
  // Delay before the first attempt (used by `upload_pending`).
  delayMs?: number;
}

@Injectable()
export class PortfolioCleanupJobRepository extends AbstractRepository<PortfolioCleanupJob> {
  constructor(
    @InjectModel(PortfolioCleanupJob.name)
    private readonly jobModel: Model<PortfolioCleanupJob>,
  ) {
    super(jobModel);
  }

  // ---------------------------------------------------------------------
  // Registration
  // ---------------------------------------------------------------------

  // Idempotent per publicId (upsert with $setOnInsert). Processes the ids in
  // batches of 500; pass the session to make it part of a transaction.
  public async enqueue(
    publicIds: readonly string[],
    reason: CleanupJobReason,
    session?: ClientSession,
    options: EnqueueOptions = {},
  ): Promise<void> {
    const unique = [...new Set(publicIds)];
    if (unique.length === 0) return;

    const nextAttemptAt = new Date(Date.now() + (options.delayMs ?? 0));

    for (const batch of chunk(unique, BULK_BATCH_SIZE)) {
      const operations: AnyBulkWriteOperation<PortfolioCleanupJob>[] = batch.map(
        (publicId) => ({
          updateOne: {
            filter: { publicId },
            update: {
              $setOnInsert: {
                publicId,
                reason,
                status: CleanupJobStatus.PENDING,
                attempts: 0,
                nextAttemptAt,
                leaseUntil: null,
                claimToken: null,
                lastError: null,
                failedAt: null,
              },
            },
            upsert: true,
          },
        }),
      );

      await this.jobModel.bulkWrite(operations, { session, ordered: false });
    }
  }

  // Removes only `upload_pending` jobs (called inside the transaction that
  // pins the uploaded photos to a project).
  public async removeUploadPending(
    publicIds: readonly string[],
    session?: ClientSession,
  ): Promise<void> {
    if (publicIds.length === 0) return;

    await this.jobModel.deleteMany(
      {
        publicId: { $in: [...publicIds] },
        reason: CleanupJobReason.UPLOAD_PENDING,
      },
      { session },
    );
  }

  // Called after an immediate Cloudinary deletion succeeded. A worker that
  // is processing the same job is harmless: its fenced `complete` matches
  // nothing.
  public async removeByPublicIds(
    publicIds: readonly string[],
    session?: ClientSession,
  ): Promise<void> {
    if (publicIds.length === 0) return;

    await this.jobModel.deleteMany(
      { publicId: { $in: [...publicIds] } },
      { session },
    );
  }

  // ---------------------------------------------------------------------
  // Worker operations
  // ---------------------------------------------------------------------

  // Atomic claim. Never claims a job whose attempts reached maxAttempts.
  // Claims either a ready PENDING job or a PROCESSING job whose lease
  // expired. Increments attempts and issues a fresh claimToken.
  public async claimNext(
    now: Date,
    maxAttempts: number,
    leaseMs: number,
  ): Promise<PortfolioCleanupJob | null> {
    const filter: QueryFilter<PortfolioCleanupJob> = {
      attempts: { $lt: maxAttempts },
      $or: [
        {
          status: CleanupJobStatus.PENDING,
          nextAttemptAt: { $lte: now },
        },
        {
          status: CleanupJobStatus.PROCESSING,
          leaseUntil: { $lt: now },
        },
      ],
    };

    return this.jobModel
      .findOneAndUpdate(
        filter,
        {
          $set: {
            status: CleanupJobStatus.PROCESSING,
            leaseUntil: new Date(now.getTime() + leaseMs),
            claimToken: randomUUID(),
          },
          $inc: { attempts: 1 },
        },
        { returnDocument: 'after', sort: { nextAttemptAt: 1, _id: 1 } },
      )
      .lean<PortfolioCleanupJob>();
  }

  // Jobs that can no longer be claimed (attempts exhausted) become FAILED:
  // PROCESSING with an expired lease, and PENDING that reached the maximum.
  public async failExhausted(now: Date, maxAttempts: number): Promise<number> {
    const result = await this.jobModel.updateMany(
      {
        attempts: { $gte: maxAttempts },
        $or: [
          {
            status: CleanupJobStatus.PROCESSING,
            leaseUntil: { $lt: now },
          },
          { status: CleanupJobStatus.PENDING },
        ],
      },
      {
        $set: {
          status: CleanupJobStatus.FAILED,
          failedAt: now,
          lastError: 'Max attempts exhausted',
          leaseUntil: null,
          claimToken: null,
        },
      },
    );

    return result.modifiedCount;
  }

  // Fenced: applies only while this worker still owns the claim.
  public async renewLease(
    id: Types.ObjectId | string,
    claimToken: string,
    leaseUntil: Date,
  ): Promise<boolean> {
    const result = await this.jobModel.updateOne(
      {
        _id: toObjectId(id),
        claimToken,
        status: CleanupJobStatus.PROCESSING,
      },
      { $set: { leaseUntil } },
    );

    return result.matchedCount > 0;
  }

  // Fenced: success -> the job is deleted.
  public async complete(
    id: Types.ObjectId | string,
    claimToken: string,
  ): Promise<boolean> {
    const result = await this.jobModel.deleteOne({
      _id: toObjectId(id),
      claimToken,
      status: CleanupJobStatus.PROCESSING,
    });

    return result.deletedCount > 0;
  }

  // Fenced: failed attempt -> back to PENDING with a backoff time.
  public async release(
    id: Types.ObjectId | string,
    claimToken: string,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<boolean> {
    const result = await this.jobModel.updateOne(
      {
        _id: toObjectId(id),
        claimToken,
        status: CleanupJobStatus.PROCESSING,
      },
      {
        $set: {
          status: CleanupJobStatus.PENDING,
          nextAttemptAt,
          lastError,
          leaseUntil: null,
          claimToken: null,
        },
      },
    );

    return result.matchedCount > 0;
  }

  // Fenced: last attempt failed -> FAILED, kept for review.
  public async markFailed(
    id: Types.ObjectId | string,
    claimToken: string,
    lastError: string,
    now: Date,
  ): Promise<boolean> {
    const result = await this.jobModel.updateOne(
      {
        _id: toObjectId(id),
        claimToken,
        status: CleanupJobStatus.PROCESSING,
      },
      {
        $set: {
          status: CleanupJobStatus.FAILED,
          failedAt: now,
          lastError,
          leaseUntil: null,
          claimToken: null,
        },
      },
    );

    return result.matchedCount > 0;
  }

  // ---------------------------------------------------------------------
  // Admin review / manual retry
  // ---------------------------------------------------------------------

  public async findPageByStatus(
    status: CleanupJobStatus,
    options: PageOptions = {},
  ): Promise<PortfolioPage<PortfolioCleanupJob>> {
    const { page, limit, skip } = normalizePage(options);

    const [items, total] = await Promise.all([
      this.jobModel
        .find({ status })
        .sort({ failedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean<PortfolioCleanupJob[]>(),
      this.jobModel.countDocuments({ status }),
    ]);

    return { items, total, page, limit };
  }

  // Only FAILED jobs can be retried. Returns null otherwise.
  public async resetForRetry(
    id: Types.ObjectId | string,
  ): Promise<PortfolioCleanupJob | null> {
    return this.jobModel
      .findOneAndUpdate(
        { _id: toObjectId(id), status: CleanupJobStatus.FAILED },
        {
          $set: {
            status: CleanupJobStatus.PENDING,
            attempts: 0,
            nextAttemptAt: new Date(),
            leaseUntil: null,
            claimToken: null,
          },
          $unset: { failedAt: '', lastError: '' },
        },
        { returnDocument: 'after' },
      )
      .lean<PortfolioCleanupJob>();
  }
}