import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

@Injectable()
export class AiApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();

    const providedApiKey = request.headers['x-api-key'];
    const validApiKey = process.env.AI_SERVICE_API_KEY;

    if (!validApiKey || typeof providedApiKey !== 'string' || !providedApiKey) {
      throw new UnauthorizedException('Invalid API Key');
    }

    const providedHash = createHash('sha256').update(providedApiKey).digest();

    const validHash = createHash('sha256').update(validApiKey).digest();

    if (!timingSafeEqual(providedHash, validHash)) {
      throw new UnauthorizedException('Invalid API Key');
    }

    return true;
  }
}
