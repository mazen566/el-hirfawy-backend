import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import {
  CleanupJobReason,
  CleanupJobStatus,
} from '../../common/enums/portfolio.enums.js';

@Schema({
  timestamps: true,
  collection: 'portfolio_cleanup_jobs',
})
export class PortfolioCleanupJob {
  readonly _id: Types.ObjectId;

  @Prop({ type: String, required: true })
  publicId: string;

  @Prop({
    type: String,
    enum: CleanupJobStatus,
    default: CleanupJobStatus.PENDING,
  })
  status: CleanupJobStatus;

  @Prop({ type: Number, default: 0, min: 0 })
  attempts: number;

  @Prop({ type: Date, required: true, default: Date.now })
  nextAttemptAt: Date;

  @Prop({ type: Date, default: null })
  leaseUntil: Date | null;

  // Changes on every claim (fencing).
  @Prop({ type: String, default: null })
  claimToken: string | null;

  @Prop({ type: String, default: null })
  lastError: string | null;

  @Prop({ type: Date, default: null })
  failedAt: Date | null;

  @Prop({
    type: String,
    enum: CleanupJobReason,
    required: true,
  })
  reason: CleanupJobReason;

  // Added by `timestamps: true`.
  createdAt: Date;
  updatedAt: Date;
}

export const PortfolioCleanupJobSchema =
  SchemaFactory.createForClass(PortfolioCleanupJob);

// One job per image; enables upsert on enqueue.
PortfolioCleanupJobSchema.index({ publicId: 1 }, { unique: true });

// Claim ready jobs (PENDING and nextAttemptAt <= now).
PortfolioCleanupJobSchema.index({ status: 1, nextAttemptAt: 1 });

// Claim expired leases (PROCESSING and leaseUntil < now) and sweep exhausted.
PortfolioCleanupJobSchema.index({ status: 1, leaseUntil: 1 });

// Admin list of FAILED jobs, newest first.
PortfolioCleanupJobSchema.index({ status: 1, failedAt: -1, _id: -1 });