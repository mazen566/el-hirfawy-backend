import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ProviderOfferQuota,
  ProviderOfferQuotaRepository,
  ProviderOfferQuotaSchema,
} from '../../models/index.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: ProviderOfferQuota.name,
        schema: ProviderOfferQuotaSchema,
      },
    ]),
  ],
  providers: [ProviderOfferQuotaRepository],
  exports: [ProviderOfferQuotaRepository],
})
export class ProviderOfferQuotaModule {}
