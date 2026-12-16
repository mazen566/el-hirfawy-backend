import {
  Body,
  Controller,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { OfferService } from './offer.service.js';
import { CreateOfferDto } from './dto/create-offer.dto.js';
import { Auth, User, UserRole } from '../../common/index.js';


@Controller('offers')
export class OfferController {
  constructor(
    private readonly offerService: OfferService,
  ) {}

  // Provider creates an offer.
  @Post()
  @Auth(UserRole.PROVIDER)
  create(
    @Body() createOfferDto: CreateOfferDto,
    @User() user: any,
  ) {
    return this.offerService.create(
      user._id,
      createOfferDto,
    );
  }

  // Provider gets their own offers.
  @Get()
  @Auth(UserRole.PROVIDER)
  findMyOffers(
    @User() user: any,
  ) {
    return this.offerService.findByProvider(user._id);
  }

  // Get available service requests for provider (requests they haven't offered on yet)
  @Get('available')
  @Auth(UserRole.PROVIDER)
  async findAvailableRequests(@User() user: any) {
    return this.offerService.findAvailableRequests(user._id);
  }

  // Customer sees all offers for their request.
  // Provider sees only their own offer for that request.
  @Get('service-request/:serviceRequestId')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER)
  findByServiceRequest(
    @Param('serviceRequestId') serviceRequestId: string,
    @User() user: any,
  ) {
    return this.offerService.findByServiceRequest(
      serviceRequestId,
      user._id,
      user.role,
    );
  }

  // Customer accepts an offer.
  @Post(':id/accept')
  @Auth(UserRole.CUSTOMER)
  accept(
    @Param('id') id: string,
    @User() user: any,
  ) {
    return this.offerService.acceptOffer(
      id,
      user._id,
    );
  }

  // Customer rejects an offer.
  @Post(':id/reject')
  @Auth(UserRole.CUSTOMER)
  reject(
    @Param('id') id: string,
    @User() user: any,
  ) {
    return this.offerService.rejectOffer(
      id,
      user._id,
    );
  }

  // Provider withdraws their offer.
  @Post(':id/withdraw')
  @Auth(UserRole.PROVIDER)
  withdraw(
    @Param('id') id: string,
    @User() user: any,
  ) {
    return this.offerService.withdrawOffer(
      id,
      user._id,
    );
  }
}