import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_TITLE_MAX_LENGTH,
} from './portfolio.shared.js';

@Schema({ _id: false })
export class PortfolioPhoto {
  @Prop({ type: String, required: true })
  public_id: string;

  @Prop({ type: String, required: true })
  secure_url: string;
}

export const PortfolioPhotoSchema = SchemaFactory.createForClass(PortfolioPhoto);

@Schema({
  timestamps: true,
  collection: 'portfolio_projects',
})
export class PortfolioProject {
  readonly _id: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'ProviderPortfolio',
    required: true,
  })
  portfolio: Types.ObjectId;

  // Denormalized owner. Never changes; used for ownership checks in a
  // single filter ({ _id, provider }).
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
  })
  provider: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    maxlength: PROJECT_TITLE_MAX_LENGTH,
  })
  title: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    maxlength: PROJECT_DESCRIPTION_MAX_LENGTH,
  })
  description: string;

  // No minimum at schema level. The maximum (2) is enforced atomically by
  // the repository update conditions.
  @Prop({
    type: [PortfolioPhotoSchema],
    default: [],
  })
  photos: PortfolioPhoto[];

  // Added by `timestamps: true`.
  createdAt: Date;
  updatedAt: Date;
}

export const PortfolioProjectSchema =
  SchemaFactory.createForClass(PortfolioProject);

// Paginated project list of a Portfolio, counts, and deleteMany by portfolio.
PortfolioProjectSchema.index({ portfolio: 1, createdAt: 1, _id: 1 });