import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard, RolesGuard, UserRole } from '../../common/index.js';
import type { UserRepository } from '../../models/index.js';
import { ReviewController } from './review.controller.js';

type HandlerName = Exclude<keyof ReviewController, never>;

const makeContext = (handlerName: HandlerName, user?: { role: string }) =>
  ({
    getHandler: () => ReviewController.prototype[handlerName],
    getClass: () => ReviewController,
    switchToHttp: () => ({
      getRequest: () => ({ user, headers: {} }),
    }),
  }) as unknown as ExecutionContext;

const { CUSTOMER, PROVIDER, ADMIN } = UserRole;

const matrix: Array<[HandlerName, UserRole[]]> = [
  ['create', [CUSTOMER]],
  ['update', [CUSTOMER, ADMIN]],
  ['remove', [CUSTOMER, ADMIN]],
  ['getMine', [CUSTOMER]],
  ['getProviderReviews', [CUSTOMER, PROVIDER, ADMIN]],
  ['getProviderStats', [CUSTOMER, PROVIDER, ADMIN]],
  ['getAll', [ADMIN]],
];

describe('Review permissions', () => {
  const rolesGuard = new RolesGuard(new Reflector());

  describe.each(matrix)('%s', (handlerName, allowed) => {
    it.each([CUSTOMER, PROVIDER, ADMIN])('role %s', (role) => {
      const context = makeContext(handlerName, { role });

      if (allowed.includes(role)) {
        expect(rolesGuard.canActivate(context)).toBe(true);
      } else {
        expect(() => rolesGuard.canActivate(context)).toThrow(
          ForbiddenException,
        );
      }
    });

    it('is protected by AuthGuard and RolesGuard', () => {
      const guards = Reflect.getMetadata(
        '__guards__',
        ReviewController.prototype[handlerName],
      ) as unknown[];

      expect(guards).toContain(AuthGuard);
      expect(guards).toContain(RolesGuard);
    });
  });

  it('never lets a provider write reviews', () => {
    for (const name of ['create', 'update', 'remove'] as const) {
      expect(() =>
        rolesGuard.canActivate(makeContext(name, { role: PROVIDER })),
      ).toThrow(ForbiddenException);
    }
  });

  it('exposes the expected routes', () => {
    const path = (name: HandlerName) =>
      Reflect.getMetadata('path', ReviewController.prototype[name]);

    expect(path('getMine')).toBe('my');
    expect(path('getProviderReviews')).toBe('provider/:providerId');
    expect(path('getProviderStats')).toBe('provider/:providerId/stats');
    expect(path('update')).toBe(':id');
    expect(path('remove')).toBe(':id');
  });

  it('rejects an unauthenticated request (no Authorization header)', async () => {
    const guard = new AuthGuard(
      { verify: vi.fn() } as unknown as JwtService,
      { getOne: vi.fn() } as unknown as UserRepository,
      new Reflector(),
    );

    await expect(
      guard.canActivate(makeContext('create')),
    ).rejects.toThrow(UnauthorizedException);
  });
});