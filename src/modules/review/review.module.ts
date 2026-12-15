import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { ReviewRepository } from '../../models/review/review.repository.js';
import { Review, ReviewSchema } from '../../models/review/review.schema.js';
import { UserMongoModule } from '../../shared/index.js';
import { BookingModule } from '../booking/booking.module.js';
import { ReviewController } from './review.controller.js';
import { ReviewService } from './review.service.js';

@Module({
  imports: [
    UserMongoModule,
    BookingModule, // exports BookingRepository
    MongooseModule.forFeature([{ name: Review.name, schema: ReviewSchema }]),
  ],
  controllers: [ReviewController],
  providers: [ReviewService, ReviewRepository, JwtService],
})
export class ReviewModule {}