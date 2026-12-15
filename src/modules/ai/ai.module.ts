import { Module } from '@nestjs/common';
import { AiApiKeyGuard } from '../../common/index.js';
import { CategoriesModule } from '../categories/categories.module.js';
import { AiCategoriesController } from './ai.controller.js';
import { AiVerificationService } from './ai.service.js';

@Module({
  imports: [CategoriesModule],
  controllers: [AiCategoriesController],
  providers: [AiVerificationService, AiApiKeyGuard],
  exports: [AiVerificationService],
})
export class AiModule {}
