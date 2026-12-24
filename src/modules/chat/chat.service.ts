import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import axios from 'axios';

export interface ChatStartResponse {
  conversationId: string;
  messageId: string;
  status: string;
  message: string;
}

@Injectable()
export class ChatService {
  private get baseUrl(): string {
    const url = process.env.AI_CHAT_BASE_URL;

    if (!url) {
      throw new InternalServerErrorException('AI Chat service URL is missing');
    }

    return url.replace(/\/+$/, '');
  }

  private get headers() {
    const apiKey = process.env.AI_SERVICE_API_KEY_2;

    if (!apiKey) {
      throw new InternalServerErrorException('AI Chat API key is missing');
    }

    return {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
    };
  }

  async startConversation(userId: string) {
    try {
      const response = await axios.post<ChatStartResponse>(
        `${this.baseUrl}/chat/start`,
        { userId },
        {
          headers: this.headers,
          timeout: 60000,
        },
      );

      return response.data;
    } catch (error) {
      this.handleAiError(error);
    }
  }

  async sendMessage(userId: string, conversationId: string, message: string) {
    try {
      const response = await axios.post(
        `${this.baseUrl}/chat`,
        {
          userId,
          conversationId,
          message,
        },
        {
          headers: this.headers,
          timeout: 60000,
        },
      );

      return response.data;
    } catch (error) {
      this.handleAiError(error);
    }
  }

  private handleAiError(error: unknown): never {
    if (axios.isAxiosError(error)) {
      console.error(
        'AI Chat API Error:',
        error.response?.data || error.message,
      );

      throw new ServiceUnavailableException(
        'AI Chat service is currently unavailable',
      );
    }

    throw error;
  }
}
