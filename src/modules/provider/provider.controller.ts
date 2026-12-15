import { Controller, Get } from '@nestjs/common';
import { Auth, User, UserRole } from '../../common/index.js';
import { ProviderService } from './provider.service.js';

@Controller('providers')
export class ProviderController {
  constructor(private readonly providerService: ProviderService) {}

  @Get('nearby')
  @Auth(UserRole.CUSTOMER)
  async getNearbyProviders(@User() user: any) {
    const providers = await this.providerService.getNearbyProviders(user._id);

    return {
      success: true,
      message: 'Nearby providers retrieved successfully',
      data: providers,
    };
  }
}
