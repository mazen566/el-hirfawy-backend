import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Document } from 'mongoose';
import { Types } from 'mongoose';
import { BookingStatus } from '../../common/index.js';

export type BookingDocument = Booking & Document;

@Schema({
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
})
export class Booking {
  @Prop({
    type: Types.ObjectId,
    ref: 'Offer',
    required: true,
  })
  offerId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'ServiceRequest',
    required: true,
  })
  serviceRequestId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
  })
  customerId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
  })
  providerId: Types.ObjectId;

  @Prop({
    type: Number,
    min: 0.01,
    required: true,
    validate: {
      validator: (value: number) =>
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Agreed price must have at most 2 decimal places',
    },
  })
  agreedPrice: number;

  @Prop({
    type: Number,
    min: 0,
    max: 1,
    required: true,
    default: 0.15,
  })
  platformFeeRate: number;

  @Prop({
    type: Number,
    min: 0,
    required: true,
    validate: {
      validator: (value: number) =>
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Platform fee must have at most 2 decimal places',
    },
  })
  platformFeeAmount: number;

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
    enum: BookingStatus,
    default: BookingStatus.CONFIRMED,
  })
  status: BookingStatus;

  @Prop({ type: Date })
  customerConfirmedAt?: Date;

  @Prop({ type: Date })
  providerConfirmedAt?: Date;

  @Prop({
    type: [String],
    default: [],
  })
  providerBeforeImages: string[];

  @Prop({
    type: [String],
    default: [],
  })
  providerAfterImages: string[];
}

export const BookingSchema = SchemaFactory.createForClass(Booking);

// One booking per accepted offer and one booking per service request.
BookingSchema.index({ offerId: 1 }, { unique: true });
BookingSchema.index({ serviceRequestId: 1 }, { unique: true });

BookingSchema.index({ customerId: 1, createdAt: -1 });
BookingSchema.index({ providerId: 1, createdAt: -1 });
BookingSchema.index({ status: 1 });
