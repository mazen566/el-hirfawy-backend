import { Module, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection, MongooseModule } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { CloudinaryService } from '../../common/index.js';
import {
  PortfolioCleanupJob,
  PortfolioCleanupJobRepository,
  PortfolioCleanupJobSchema,
  PortfolioProject,
  PortfolioProjectRepository,
  PortfolioProjectSchema,
  ProviderPortfolio,
  ProviderPortfolioRepository,
  ProviderPortfolioSchema,
} from '../../models/index.js';
import { UserMongoModule } from '../../shared/index.js';
import { assertTransactionsSupported } from './mongo-topology.check.js';
import { PortfolioCleanupService } from './portfolio-cleanup.service.js';
import { ProviderPortfolioController } from './provider-portfolio.controller.js';
import { ProviderPortfolioService } from './provider-portfolio.service.js';

@Module({
  imports: [
    UserMongoModule,
    MongooseModule.forFeature([
      { name: ProviderPortfolio.name, schema: ProviderPortfolioSchema },
      { name: PortfolioProject.name, schema: PortfolioProjectSchema },
      { name: PortfolioCleanupJob.name, schema: PortfolioCleanupJobSchema },
    ]),
  ],
  controllers: [ProviderPortfolioController],
  providers: [
    ProviderPortfolioService,
    PortfolioCleanupService,
    ProviderPortfolioRepository,
    PortfolioProjectRepository,
    PortfolioCleanupJobRepository,
    JwtService,
    CloudinaryService,
  ],
  exports: [ProviderPortfolioService],
})
export class ProviderPortfolioModule implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  // Fails the whole application start when transactions are not supported.
  async onModuleInit(): Promise<void> {
    const db = this.connection.db;

    if (!db) {
      throw new Error('MongoDB connection is not ready');
    }

    const hello = (await db.admin().command({ hello: 1 })) as Record<
      string,
      unknown
    >;

    assertTransactionsSupported(hello);
  }
}