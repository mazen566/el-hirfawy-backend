import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  ProviderAvailability,
  VerificationStatus,
} from '../../common/index.js';
import { User } from '../user/user.schema.js';

@Schema()
export class Provider extends User {
  // Professional Information

  @Prop({ type: String, trim: true, default: null })
  service: string | null;

  @Prop({ type: Number, default: null, min: 0 })
  experience: number | null;

  @Prop({ type: String, default: null })
  bio: string | null;

  // Verification

  @Prop({
    type: String,
    enum: VerificationStatus,
    default: VerificationStatus.PENDING,
  })
  verificationStatus: VerificationStatus;

  @Prop({ type: String, default: null })
  idCardImageKey: string | null;

  @Prop({ type: String, default: null })
  selfieImageKey: string | null;

  @Prop({ type: String, default: null, trim: true })
  aiResult: string | null;

  @Prop({
    type: Date,
  })
  verifiedAt?: Date;

  @Prop({
    type: String,
  })
  verifiedBy?: string;

  @Prop({
    type: String,
    trim: true,
    maxlength: 1000,
  })
  rejectionReason?: string;

  // Rating

  @Prop({
    type: Number,
    default: 0,
    min: 0,
    max: 5,
  })
  ratingAvg: number;

  @Prop({
    type: Number,
    default: 0,
    min: 0,
  })
  ratingCount: number;

  // Completed Services

  @Prop({
    type: Number,
    default: 0,
    min: 0,
  })
  totalCompletedServices: number;

  @Prop({
    type: Number,
    default: 0,
    min: 0,
    validate: {
      validator: (value: number) =>
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Amount must have at most 2 decimal places',
    },
  })
  totalCompletedBookingAmount: number;

  // Availability

  @Prop({
    type: String,
    enum: ProviderAvailability,
    default: ProviderAvailability.OFFLINE,
  })
  availabilityStatus: ProviderAvailability;
}

export const ProviderSchema = SchemaFactory.createForClass(Provider);
