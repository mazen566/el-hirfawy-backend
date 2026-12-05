import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
})
export class ProviderOfferQuota {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
  })
  provider: Types.ObjectId;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    max: 4,
  })
  pendingOffersCount: number;
}

export const ProviderOfferQuotaSchema =
  SchemaFactory.createForClass(ProviderOfferQuota);

ProviderOfferQuotaSchema.index({ provider: 1 }, { unique: true });
