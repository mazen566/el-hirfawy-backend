import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole, VerificationStatus } from '../../common/index.js';
import { PUBLIC } from '../decorators/public.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const publicVal = this.reflector.get(PUBLIC, context.getHandler());

    if (publicVal) return true;

    const request = context.switchToHttp().getRequest();

    const roles = this.reflector.getAllAndMerge<string[]>(Roles, [
      context.getClass(),
      context.getHandler(),
    ]);

    if (!roles || roles.length === 0) return true;

    // Check user role
    if (!roles.includes(request.user.role)) {
      throw new ForbiddenException('You are not allowed');
    }

    // Check provider verification status
    const isProviderAllowed = roles.includes(UserRole.PROVIDER);

    if (
      isProviderAllowed &&
      request.user.role === UserRole.PROVIDER &&
      request.user.verificationStatus !== VerificationStatus.APPROVED
    ) {
      throw new ForbiddenException(
        'Your account must be approved before applying for jobs',
      );
    }

    return true;
  }
}
