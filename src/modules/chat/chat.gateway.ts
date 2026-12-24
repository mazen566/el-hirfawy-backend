import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AccountStatus } from '../../common/enums/user.enums.js';
import { UserRepository } from '../../models/user/user.repository.js';
import { ChatService } from './chat.service.js';

interface SendMessagePayload {
  conversationId: string;
  message: string;
}

@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin: '*',
  },
})
export class ChatGateway implements OnGatewayInit {
  constructor(
    private readonly jwtService: JwtService,
    private readonly userRepository: UserRepository,
    private readonly chatService: ChatService,
  ) {}

  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        const authorization = client.handshake.headers.authorization;

        const token =
          typeof authorization === 'string' &&
          authorization.startsWith('Bearer ')
            ? authorization.substring(7)
            : null;

        if (!token) {
          return next(new Error('Access token is required'));
        }

        const payload = this.jwtService.verify<{
          _id: string;
          role: string;
          email: string;
        }>(token, {
          secret: process.env.ACCESS_JWT_SECRET,
        });

        const user = await this.userRepository.getOne({
          _id: payload._id,
        });

        if (!user) {
          return next(new Error('User not found'));
        }

        if (user.status !== AccountStatus.ACTIVE) {
          return next(new Error('Account is not active'));
        }

        client.data.user = user;

        next();
      } catch {
        next(new Error('Invalid or expired access token'));
      }
    });
  }

  @SubscribeMessage('chat:start')
  async startConversation(@ConnectedSocket() client: Socket) {
    try {
      const userId = client.data.user._id.toString();

      const result = await this.chatService.startConversation(userId);

      return {
        event: 'chat:started',
        data: result,
      };
    } catch (error) {
      throw new WsException(
        error instanceof Error ? error.message : 'Failed to start conversation',
      );
    }
  }

  @SubscribeMessage('chat:message')
  async sendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: SendMessagePayload | string,
  ) {
    try {
      console.log('========== CHAT MESSAGE RECEIVED ==========');
      console.log('Payload:', payload);
      console.log('Payload Type:', typeof payload);

      // Handle JSON string payload from Postman
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {
          throw new WsException('Invalid JSON payload');
        }
      }

      if (
        !payload ||
        typeof payload !== 'object' ||
        typeof payload.conversationId !== 'string' ||
        !payload.conversationId.trim() ||
        typeof payload.message !== 'string' ||
        !payload.message.trim()
      ) {
        throw new WsException('Invalid message payload');
      }

      const userId = client.data.user._id.toString();

      console.log('Authenticated User ID:', userId);
      console.log('Sending message to Python AI Service...');

      const result = await this.chatService.sendMessage(
        userId,
        payload.conversationId,
        payload.message,
      );

      console.log('AI RESPONSE RECEIVED:');
      console.log(JSON.stringify(result, null, 2));

      return {
        event: 'chat:response',
        data: result,
      };
    } catch (error) {
      console.error('CHAT MESSAGE ERROR:', error);

      if (error instanceof WsException) {
        throw error;
      }

      throw new WsException(
        error instanceof Error ? error.message : 'Failed to send message',
      );
    }
  }
}
