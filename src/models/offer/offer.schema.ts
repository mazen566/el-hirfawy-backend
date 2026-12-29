import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { OfferCloseReason, OfferStatus } from '../../common/index.js';

@Schema({
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
})
export class Offer {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
  })
  provider: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'ServiceRequest',
    required: true,
  })
  serviceRequest: Types.ObjectId;

  @Prop({
    type: Number,
    required: true,
    min: 0.01,
    validate: {
      validator: (value: number) =>
        Number.isFinite(value) &&
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Proposed price must have at most 2 decimal places.',
    },
  })
  proposedPrice: number;

  @Prop({
    type: String,
    required: true,
    match: /^\d{4}-\d{2}-\d{2}$/,
  })
  appointmentDate: string;

  @Prop({
    type: String,
    required: true,
    match: /^\d{2}:\d{2}$/,
  })
  appointmentTime: string;

  @Prop({
    type: String,
    required: true,
  })
  description: string;

  @Prop({
    type: String,
    enum: OfferStatus,
    default: OfferStatus.PENDING,
    required: true,
  })
  status: OfferStatus;

  @Prop({
    type: String,
    enum: OfferCloseReason,
    required: false,
  })
  closeReason?: OfferCloseReason;

  @Prop({
    type: Date,
    required: true,
  })
  expiresAt: Date;
}

export const OfferSchema = SchemaFactory.createForClass(Offer);

// At most one accepted offer per service request.
OfferSchema.index(
  { serviceRequest: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: OfferStatus.ACCEPTED,
    },
  },
);

// A provider cannot have two pending offers for the same request.
OfferSchema.index(
  { provider: 1, serviceRequest: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: OfferStatus.PENDING,
    },
  },
);

OfferSchema.index({ provider: 1, status: 1, createdAt: -1 });
OfferSchema.index({ expiresAt: 1 });
