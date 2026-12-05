import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Offer,
  OfferRepository,
  OfferSchema,
  ServiceRequest,
  ServiceRequestSchema,
} from '../../models/index.js';
import { UserMongoModule } from '../../shared/index.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingModule } from '../booking/booking.module.js';
import { ProviderOfferQuotaModule } from '../provider-offer-quota/provider-offer-quota.module.js';
import { OfferController } from './offer.controller.js';
import { OfferService } from './offer.service.js';

@Module({
  imports: [
    AuthModule,
    UserMongoModule,
    MongooseModule.forFeature([
      {
        name: Offer.name,
        schema: OfferSchema,
      },
      {
        name: ServiceRequest.name,
        schema: ServiceRequestSchema,
      },
    ]),
    ProviderOfferQuotaModule,
    BookingModule,
  ],
  controllers: [OfferController],
  providers: [OfferService, OfferRepository],
  exports: [OfferService, OfferRepository],
})
export class OfferModule {}
