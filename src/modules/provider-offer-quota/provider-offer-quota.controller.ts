import { Controller, Get, Post, Body, Patch, Param, Delete } from '@nestjs/common';
import { ProviderOfferQuotaService } from './provider-offer-quota.service.js';
import { CreateProviderOfferQuotaDto } from './dto/create-provider-offer-quota.dto.js';

@Controller('provider-offer-quota')
export class ProviderOfferQuotaController {
  constructor(private readonly providerOfferQuotaService: ProviderOfferQuotaService) {}

  @Post()
  create(@Body() createProviderOfferQuotaDto: CreateProviderOfferQuotaDto) {
    return this.providerOfferQuotaService.create(createProviderOfferQuotaDto);
  }

  @Get()
  findAll() {
    return this.providerOfferQuotaService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.providerOfferQuotaService.findOne(+id);
  }

  // @Patch(':id')
  // update(@Param('id') id: string, @Body() updateProviderOfferQuotaDto: UpdateProviderOfferQuotaDto) {
  //   return this.providerOfferQuotaService.update(+id, updateProviderOfferQuotaDto);
  // }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.providerOfferQuotaService.remove(+id);
  }
}
