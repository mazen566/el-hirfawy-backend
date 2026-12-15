import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { Booking } from '../booking/booking.schema.js';

@Schema({ timestamps: true })
export class Review {
  readonly _id: Types.ObjectId;

  // Each review belongs to exactly one booking.
  // Uniqueness is enforced by the partial index declared below.
  @Prop({
    type: Types.ObjectId,
    ref: Booking.name,
    required: true,
  })
  booking: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  customer: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  provider: Types.ObjectId;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: 5,
    validate: {
      validator: Number.isInteger,
      message: 'rating must be an integer',
    },
  })
  rating: number;

  @Prop({ type: String, trim: true, maxlength: 1000 })
  comment?: string;

  // Added by `timestamps: true`.
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export const ReviewSchema = SchemaFactory.createForClass(Review);

// One review per booking at a time. After a hard delete the booking can be
// reviewed again. The partial filter ignores legacy documents that have no
// `booking` field, so building this index does not fail on old test data.
ReviewSchema.index(
  { booking: 1 },
  { unique: true, partialFilterExpression: { booking: { $type: 'objectId' } } },
);

// Public list per provider (newest first) and filtering by provider.
ReviewSchema.index({ provider: 1, createdAt: -1 });

// "My reviews" for a customer.
ReviewSchema.index({ customer: 1, createdAt: -1 });

// Admin list without filters.
ReviewSchema.index({ createdAt: -1 });