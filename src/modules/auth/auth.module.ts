import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserMongoModule } from '../../shared/index.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthFactoryService } from './factory/index.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [UserMongoModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthFactoryService,
    JwtService,
    TokenService,
    AuthGuard,
    RolesGuard,
  ],
  exports: [JwtService, AuthGuard, RolesGuard],
})
export class AuthModule {}
