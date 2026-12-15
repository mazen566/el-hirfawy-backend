import { Controller, Get, UseGuards } from '@nestjs/common';
import { AiApiKeyGuard, Public } from '../../common/index.js';
import { AiVerificationService } from './ai.service.js';

@Controller('internal/ai')
export class AiCategoriesController {
  constructor(private readonly aiVerificationService: AiVerificationService) {}

  @Public()
  @Get('categories')
  @UseGuards(AiApiKeyGuard)
  async getCategories() {
    const categories =
      await this.aiVerificationService.getAvailableCategories();

    return {
      success: true,
      message: 'Available categories retrieved successfully',
      data: categories,
    };
  }
}
