import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CategoriesModule } from './modules/categories/categories.module.js';
import { ProviderModule } from './modules/provider/provider.module.js';
import { ServiceRequestModule } from './modules/service-request/service-request.module.js';
import { UserModule } from './modules/user/user.module.js';
import { UserMongoModule } from './shared/index.js';
import { AiModule } from './modules/ai/ai.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    MongooseModule.forRoot(process.env.MONGODB_URI as string, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      onConnectionCreate: (connection: Connection) => {
        connection.on('connected', () => {
          console.log('Connected to MongoDB successfully');
        });
        connection.on('error', (error) => {
          console.error('MongoDB connection error:', error.message);
        });
        return connection;
      },
    }),
    UserMongoModule,
    AuthModule,
    UserModule,
    ProviderModule,
    AdminModule,
    CategoriesModule,
    ServiceRequestModule,
    AiModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
