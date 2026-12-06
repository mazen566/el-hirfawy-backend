// Must stay the first import: class-transformer's @Type() and the other
// decorators call Reflect.getMetadata when the DTO classes are defined.
// This spec imports no Nest module (which would load it indirectly).
import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { GetReviewsDto, PaginationQueryDto } from './dto/get-review.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';

const options = { whitelist: true, forbidNonWhitelisted: true };
const bookingId = '665f1c2e8b3a4d0012345678';

const errorsOf = async <T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) => validate(plainToInstance(cls, plain), options);

describe('CreateReviewDto', () => {
  it('accepts a valid body', async () => {
    expect(
      await errorsOf(CreateReviewDto, { bookingId, rating: 5, comment: 'ok' }),
    ).toHaveLength(0);
  });

  it('accepts a body without comment', async () => {
    expect(
      await errorsOf(CreateReviewDto, { bookingId, rating: 1 }),
    ).toHaveLength(0);
  });

  it.each([0, 6, 3.5, -1, '5', null])('rejects rating %s', async (rating) => {
    expect(
      (await errorsOf(CreateReviewDto, { bookingId, rating })).length,
    ).toBeGreaterThan(0);
  });

  it('accepts a comment of exactly 1000 characters', async () => {
    expect(
      await errorsOf(CreateReviewDto, {
        bookingId,
        rating: 5,
        comment: 'a'.repeat(1000),
      }),
    ).toHaveLength(0);
  });

  it('rejects a comment longer than 1000 characters', async () => {
    expect(
      (
        await errorsOf(CreateReviewDto, {
          bookingId,
          rating: 5,
          comment: 'a'.repeat(1001),
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('rejects an empty comment', async () => {
    expect(
      (await errorsOf(CreateReviewDto, { bookingId, rating: 5, comment: '' }))
        .length,
    ).toBeGreaterThan(0);
  });

  it('rejects a missing or invalid bookingId', async () => {
    expect((await errorsOf(CreateReviewDto, { rating: 5 })).length).toBeGreaterThan(0);
    expect(
      (await errorsOf(CreateReviewDto, { bookingId: 'nope', rating: 5 })).length,
    ).toBeGreaterThan(0);
  });

  it('rejects client-supplied provider/customer ids', async () => {
    expect(
      (
        await errorsOf(CreateReviewDto, {
          bookingId,
          rating: 5,
          providerId: bookingId,
          customerId: bookingId,
        })
      ).length,
    ).toBeGreaterThan(0);
  });
});

describe('UpdateReviewDto', () => {
  it('accepts rating only, comment only, or both', async () => {
    expect(await errorsOf(UpdateReviewDto, { rating: 3 })).toHaveLength(0);
    expect(await errorsOf(UpdateReviewDto, { comment: 'x' })).toHaveLength(0);
    expect(
      await errorsOf(UpdateReviewDto, { rating: 3, comment: 'x' }),
    ).toHaveLength(0);
  });

  it('rejects out-of-range rating and long comment', async () => {
    expect((await errorsOf(UpdateReviewDto, { rating: 6 })).length).toBeGreaterThan(0);
    expect(
      (await errorsOf(UpdateReviewDto, { comment: 'a'.repeat(1001) })).length,
    ).toBeGreaterThan(0);
  });

  it('rejects fields that must not be editable', async () => {
    expect(
      (await errorsOf(UpdateReviewDto, { rating: 3, provider: bookingId })).length,
    ).toBeGreaterThan(0);
  });
});

describe('Query DTOs', () => {
  it('transforms page and limit from strings', async () => {
    const dto = plainToInstance(PaginationQueryDto, { page: '2', limit: '10' });

    expect(await validate(dto, options)).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(10);
  });

  it.each([{ page: '0' }, { limit: '51' }, { limit: 'abc' }])(
    'rejects %o',
    async (query) => {
      expect((await errorsOf(PaginationQueryDto, query)).length).toBeGreaterThan(0);
    },
  );

  it('accepts admin filters', async () => {
    const dto = plainToInstance(GetReviewsDto, {
      providerId: bookingId,
      rating: '4',
      order: 'asc',
    });

    expect(await validate(dto, options)).toHaveLength(0);
    expect(dto.rating).toBe(4);
  });

  it.each([
    { providerId: 'bad' },
    { rating: '9' },
    { order: 'sideways' },
  ])('rejects admin filter %o', async (query) => {
    expect((await errorsOf(GetReviewsDto, query)).length).toBeGreaterThan(0);
  });
});