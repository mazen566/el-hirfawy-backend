import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLEANUP_BASE_BACKOFF_MS,
  CLEANUP_MAX_ATTEMPTS,
  CLEANUP_MAX_BACKOFF_MS,
  computeBackoffMs,
  PortfolioCleanupService,
} from './portfolio-cleanup.service.js';

describe('computeBackoffMs', () => {
  const noJitter = () => 0.5; // factor = 1

  it('starts at one minute and doubles', () => {
    expect(computeBackoffMs(1, noJitter)).toBe(CLEANUP_BASE_BACKOFF_MS);
    expect(computeBackoffMs(2, noJitter)).toBe(CLEANUP_BASE_BACKOFF_MS * 2);
    expect(computeBackoffMs(3, noJitter)).toBe(CLEANUP_BASE_BACKOFF_MS * 4);
  });

  it('is capped at one hour', () => {
    expect(computeBackoffMs(20, noJitter)).toBe(CLEANUP_MAX_BACKOFF_MS);
  });

  it('applies +/-20% jitter', () => {
    expect(computeBackoffMs(1, () => 0)).toBe(CLEANUP_BASE_BACKOFF_MS * 0.8);
    expect(computeBackoffMs(1, () => 1)).toBe(CLEANUP_BASE_BACKOFF_MS * 1.2);
  });
});

describe('PortfolioCleanupService.processJob', () => {
  const jobs = {
    renewLease: vi.fn(),
    complete: vi.fn(),
    release: vi.fn(),
    markFailed: vi.fn(),
    claimNext: vi.fn(),
    failExhausted: vi.fn(),
  };
  const cloudinary = { deleteImage: vi.fn() };
  let service: PortfolioCleanupService;

  const makeJob = (overrides: Record<string, unknown> = {}) =>
    ({
      _id: 'job1',
      publicId: 'img/1',
      attempts: 1,
      claimToken: 'token-1',
      ...overrides,
    }) as never;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PortfolioCleanupService(jobs as never, cloudinary as never);
  });

  it('completes (fenced by claimToken) on success', async () => {
    cloudinary.deleteImage.mockResolvedValue(undefined);

    await service.processJob(makeJob());

    expect(jobs.complete).toHaveBeenCalledWith('job1', 'token-1');
    expect(jobs.release).not.toHaveBeenCalled();
  });

  it('releases with backoff when attempts remain', async () => {
    cloudinary.deleteImage.mockRejectedValue(new Error('boom'));

    await service.processJob(makeJob({ attempts: 2 }));

    expect(jobs.release).toHaveBeenCalledTimes(1);
    const [, token, nextAttemptAt, message] = jobs.release.mock.calls[0];
    expect(token).toBe('token-1');
    expect((nextAttemptAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(message).toContain('boom');
    expect(jobs.markFailed).not.toHaveBeenCalled();
  });

  it('marks FAILED when the last attempt fails', async () => {
    cloudinary.deleteImage.mockRejectedValue(new Error('boom'));

    await service.processJob(makeJob({ attempts: CLEANUP_MAX_ATTEMPTS }));

    expect(jobs.markFailed).toHaveBeenCalledTimes(1);
    expect(jobs.release).not.toHaveBeenCalled();
  });

  it('does nothing when the job has no claimToken', async () => {
    await service.processJob(makeJob({ claimToken: null }));
    expect(cloudinary.deleteImage).not.toHaveBeenCalled();
  });
});

describe('PortfolioCleanupService.runCycle', () => {
  const jobs = {
    renewLease: vi.fn(),
    complete: vi.fn(),
    release: vi.fn(),
    markFailed: vi.fn(),
    claimNext: vi.fn(),
    failExhausted: vi.fn(),
  };
  const cloudinary = { deleteImage: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    cloudinary.deleteImage.mockResolvedValue(undefined);
  });

  it('sweeps exhausted jobs first and stops when nothing is claimable', async () => {
    jobs.claimNext.mockResolvedValue(null);
    const service = new PortfolioCleanupService(jobs as never, cloudinary as never);

    await service.runCycle();

    expect(jobs.failExhausted).toHaveBeenCalledTimes(1);
    expect(jobs.claimNext).toHaveBeenCalledTimes(1);
  });

  it('does not run overlapping cycles in the same instance', async () => {
    let release!: () => void;
    jobs.failExhausted.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    jobs.claimNext.mockResolvedValue(null);
    const service = new PortfolioCleanupService(jobs as never, cloudinary as never);

    const first = service.runCycle();
    await service.runCycle(); // returns immediately (already running)
    expect(jobs.failExhausted).toHaveBeenCalledTimes(1);

    release();
    await first;
  });

  it('processes at most one batch (10 jobs) per cycle', async () => {
    jobs.claimNext.mockResolvedValue({
      _id: 'j',
      publicId: 'p',
      attempts: 1,
      claimToken: 't',
    });
    const service = new PortfolioCleanupService(jobs as never, cloudinary as never);

    await service.runCycle();

    expect(jobs.claimNext).toHaveBeenCalledTimes(10);
  });
});