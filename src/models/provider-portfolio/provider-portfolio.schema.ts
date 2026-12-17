import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { PortfolioStatus } from '../../common/enums/portfolio.enums.js';
import { REJECTION_REASON_MAX_LENGTH } from './portfolio.shared.js';

@Schema({
  timestamps: true,
  collection: 'provider_portfolios',
})
export class ProviderPortfolio {
  readonly _id: Types.ObjectId;

  // One Portfolio per Provider (enforced by the unique index below).
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
  })
  provider: Types.ObjectId;

  @Prop({
    type: String,
    enum: PortfolioStatus,
    default: PortfolioStatus.PENDING,
  })
  status: PortfolioStatus;

  // Incremented by every content change. Used by approve/reject to make
  // sure the admin reviewed the latest content.
  @Prop({
    type: Number,
    default: 0,
    min: 0,
  })
  contentVersion: number;

  @Prop({
    type: String,
    trim: true,
    maxlength: REJECTION_REASON_MAX_LENGTH,
  })
  rejectionReason?: string;

  @Prop({ type: Date })
  reviewedAt?: Date;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User' })
  reviewedBy?: Types.ObjectId;

  // Added by `timestamps: true`.
  createdAt: Date;
  updatedAt: Date;
}

export const ProviderPortfolioSchema =
  SchemaFactory.createForClass(ProviderPortfolio);

// One Portfolio per Provider; serves GET /me and GET /provider/:providerId.
ProviderPortfolioSchema.index({ provider: 1 }, { unique: true });

// Customer list (status = APPROVED) and admin list filtered by status,
// in the exact pagination order.
ProviderPortfolioSchema.index({ status: 1, createdAt: 1, _id: 1 });

// Admin list without a status filter.
ProviderPortfolioSchema.index({ createdAt: 1, _id: 1 });