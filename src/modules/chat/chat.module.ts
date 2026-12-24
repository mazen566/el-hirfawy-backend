import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UserMongoModule } from '../../shared/index.js';
import { ChatGateway } from './chat.gateway.js';
import { ChatService } from './chat.service.js';

@Module({
  imports: [AuthModule, UserMongoModule],
  providers: [ChatGateway, ChatService],
})
export class ChatModule {}