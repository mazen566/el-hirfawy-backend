import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Booking,
  BookingRepository,
  BookingSchema,
} from '../../models/index.js';
import { UserMongoModule } from '../../shared/index.js';
import { AuthModule } from '../auth/auth.module.js';
import { CloudinaryService } from '../../common/helpers/cloudinary.service.js';
import { BookingController } from './booking.controller.js';
import { BookingService } from './booking.service.js';

@Module({
  imports: [
    AuthModule,
    UserMongoModule,
    MongooseModule.forFeature([
      {
        name: Booking.name,
        schema: BookingSchema,
      },
    ]),
  ],
  controllers: [BookingController],
  providers: [BookingService, BookingRepository, CloudinaryService],
  exports: [BookingService, BookingRepository],
})
export class BookingModule {}
