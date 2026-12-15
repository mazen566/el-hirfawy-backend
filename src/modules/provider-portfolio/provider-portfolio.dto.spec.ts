import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ApprovePortfolioDto } from './dto/approve-portfolio.dto.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import { RejectPortfolioDto } from './dto/reject-portfolio.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';

const check = async <T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) => {
  const instance = plainToInstance(cls, plain);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, errors };
};

describe('CreateProjectDto', () => {
  it('accepts a valid project and trims text', async () => {
    const { instance, errors } = await check(CreateProjectDto, {
      title: '  Bathroom  ',
      description: '  Full renovation  ',
    });
    expect(errors).toHaveLength(0);
    expect(instance.title).toBe('Bathroom');
    expect(instance.description).toBe('Full renovation');
  });

  it('rejects empty and whitespace-only title', async () => {
    const { errors } = await check(CreateProjectDto, {
      title: '   ',
      description: 'x',
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('enforces title <= 100 and description <= 1000', async () => {
    const okEdge = await check(CreateProjectDto, {
      title: 'a'.repeat(100),
      description: 'b'.repeat(1000),
    });
    expect(okEdge.errors).toHaveLength(0);

    const tooLong = await check(CreateProjectDto, {
      title: 'a'.repeat(101),
      description: 'b'.repeat(1001),
    });
    expect(tooLong.errors).toHaveLength(2);
  });

  it.each(['status', 'provider', 'verificationStatus', 'portfolio'])(
    'rejects a client-sent "%s" field',
    async (field) => {
      const { errors } = await check(CreateProjectDto, {
        title: 't',
        description: 'd',
        [field]: 'Approved',
      });
      expect(errors.length).toBeGreaterThan(0);
    },
  );
});

describe('UpdateProjectDto', () => {
  it('requires at least one of title/description', async () => {
    const { errors } = await check(UpdateProjectDto, {});
    expect(errors.length).toBeGreaterThan(0);
  });

  it('accepts title only or description only', async () => {
    expect((await check(UpdateProjectDto, { title: 'x' })).errors).toHaveLength(0);
    expect(
      (await check(UpdateProjectDto, { description: 'x' })).errors,
    ).toHaveLength(0);
  });

  it('rejects status', async () => {
    const { errors } = await check(UpdateProjectDto, {
      title: 'x',
      status: 'Approved',
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('Approve / Reject DTOs', () => {
  it('approve requires an integer expectedVersion >= 0', async () => {
    expect((await check(ApprovePortfolioDto, {})).errors.length).toBeGreaterThan(0);
    expect(
      (await check(ApprovePortfolioDto, { expectedVersion: -1 })).errors.length,
    ).toBeGreaterThan(0);
    expect(
      (await check(ApprovePortfolioDto, { expectedVersion: 1.5 })).errors.length,
    ).toBeGreaterThan(0);
    expect(
      (await check(ApprovePortfolioDto, { expectedVersion: 0 })).errors,
    ).toHaveLength(0);
  });

  it('reject requires reason (<= 1000, trimmed) and expectedVersion', async () => {
    expect(
      (await check(RejectPortfolioDto, { reason: 'bad' })).errors.length,
    ).toBeGreaterThan(0);
    expect(
      (await check(RejectPortfolioDto, { expectedVersion: 1 })).errors.length,
    ).toBeGreaterThan(0);
    expect(
      (
        await check(RejectPortfolioDto, {
          reason: 'a'.repeat(1001),
          expectedVersion: 1,
        })
      ).errors.length,
    ).toBeGreaterThan(0);

    const ok = await check(RejectPortfolioDto, {
      reason: '  poor photos ',
      expectedVersion: 3,
    });
    expect(ok.errors).toHaveLength(0);
    expect(ok.instance.reason).toBe('poor photos');
  });
});

describe('PaginationQueryDto', () => {
  it('converts strings and caps limit at 50', async () => {
    const ok = await check(PaginationQueryDto, { page: '2', limit: '50' });
    expect(ok.errors).toHaveLength(0);
    expect(ok.instance.page).toBe(2);

    expect(
      (await check(PaginationQueryDto, { limit: '51' })).errors.length,
    ).toBeGreaterThan(0);
    expect(
      (await check(PaginationQueryDto, { page: '0' })).errors.length,
    ).toBeGreaterThan(0);
  });
});