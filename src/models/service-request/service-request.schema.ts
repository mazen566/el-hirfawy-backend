import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';

export type ServiceRequestDocument = ServiceRequest & Document;

export enum ServiceRequestStatus {
  DRAFT = 'draft',
  PENDING = 'pending',
  BOOKED = 'booked',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

@Schema({
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
})
export class ServiceRequest {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
  })
  customer: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'Category',
    required: true,
  })
  category: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
  })
  title: string;

  @Prop({
    type: String,
    required: true,
  })
  description: string;

  @Prop({
    type: [String],
    default: [],
  })
  images: string[];

  @Prop({
    type: MongooseSchema.Types.Mixed,
  })
  location?: {
    type: 'Point';
    coordinates: [number, number];
  };

  @Prop({
    type: {
      district: {
        type: String,
        required: true,
      },
      street: {
        type: String,
      },
      apartment: {
        type: String,
      },
      floor: {
        type: String,
      },
    },
  })
  address?: {
    district: string;
    street?: string;
    apartment?: string;
    floor?: string;
  };

  @Prop({
    type: Number,
    required: true,
    min: 0.01,
    validate: {
      validator: (value: number) =>
        Number.isFinite(value) &&
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Price must have at most 2 decimal places.',
    },
  })
  aiEstimatedMin: number;

  @Prop({
    type: Number,
    required: true,
    min: 0.01,
    validate: {
      validator: (value: number) =>
        Number.isFinite(value) &&
        Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
      message: 'Price must have at most 2 decimal places.',
    },
  })
  aiEstimatedMax: number;

  // @Prop({
  //   type: Number,
  //   required: true,
  //   min: 0.01,
  //   validate: {
  //     validator: (value: number) =>
  //       Number.isFinite(value) &&
  //       Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
  //     message: 'Price must have at most 2 decimal places.',
  //   },
  // })
  // customerOffer: number;

  @Prop({
    type: {
      startDate: {
        type: String,
        required: true,
      },
      endDate: {
        type: String,
        required: true,
      },
    },
    required: true,
  })
  preferredDate: {
    startDate: string;
    endDate: string;
  };

  @Prop({
    type: {
      startTime: {
        type: String,
        required: true,
      },
      endTime: {
        type: String,
        required: true,
      },
    },
    required: true,
  })
  preferredTime: {
    startTime: string;
    endTime: string;
  };

  @Prop({
    type: String,
    enum: ServiceRequestStatus,
    default: ServiceRequestStatus.DRAFT,
  })
  status: ServiceRequestStatus;
}

export const ServiceRequestSchema =
  SchemaFactory.createForClass(ServiceRequest);

ServiceRequestSchema.index({ customer: 1 });
ServiceRequestSchema.index({ category: 1 });
ServiceRequestSchema.index({ status: 1 });
ServiceRequestSchema.index({ createdAt: -1 });

ServiceRequestSchema.index({ location: '2dsphere' });
