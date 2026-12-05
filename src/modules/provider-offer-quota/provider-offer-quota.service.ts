import { Injectable } from '@nestjs/common';
import { CreateProviderOfferQuotaDto } from './dto/create-provider-offer-quota.dto.js';

@Injectable()
export class ProviderOfferQuotaService {
  create(createProviderOfferQuotaDto: CreateProviderOfferQuotaDto) {
    return 'This action adds a new providerOfferQuota';
  }

  findAll() {
    return `This action returns all providerOfferQuota`;
  }

  findOne(id: number) {
    return `This action returns a #${id} providerOfferQuota`;
  }

  // update(id: number, updateProviderOfferQuotaDto: UpdateProviderOfferQuotaDto) {
  //   return `This action updates a #${id} providerOfferQuota`;
  // }

  remove(id: number) {
    return `This action removes a #${id} providerOfferQuota`;
  }
}
