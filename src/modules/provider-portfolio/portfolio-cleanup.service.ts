import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { CloudinaryService } from '../../common/index.js';
import {
  PortfolioCleanupJob,
  PortfolioCleanupJobRepository,
} from '../../models/index.js';

export const CLEANUP_MAX_ATTEMPTS = 8;
export const CLEANUP_LEASE_MS = 5 * 60 * 1000;
export const CLEANUP_INTERVAL_MS = 30 * 1000;
export const CLEANUP_BATCH_SIZE = 10;
export const CLEANUP_LEASE_RENEW_MS = 2 * 60 * 1000;
export const CLEANUP_OPERATION_TIMEOUT_MS = 60 * 1000;
export const CLEANUP_BASE_BACKOFF_MS = 60 * 1000;
export const CLEANUP_MAX_BACKOFF_MS = 60 * 60 * 1000;
export const CLEANUP_JITTER = 0.2;
const FIRST_RUN_DELAY_MS = 5 * 1000;

// 1 min, 2 min, 4 min ... capped at 1 hour, with +/-20% jitter.
export function computeBackoffMs(
  attempts: number,
  random: () => number = Math.random,
): number {
  const exponent = Math.max(attempts - 1, 0);
  const base = Math.min(
    CLEANUP_BASE_BACKOFF_MS * 2 ** exponent,
    CLEANUP_MAX_BACKOFF_MS,
  );
  const factor = 1 + (random() * 2 - 1) * CLEANUP_JITTER;
  return Math.round(base * factor);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Cloudinary operation timed out after ${ms}ms`)),
      ms,
    );
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

@Injectable()
export class PortfolioCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PortfolioCleanupService.name);

  private interval?: NodeJS.Timeout;
  private firstRun?: NodeJS.Timeout;
  private running = false;
  private destroyed = false;

  constructor(
    private readonly jobs: PortfolioCleanupJobRepository,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  // NOTE: setInterval does not run while the application is stopped. Jobs
  // stay in MongoDB and the first cycles after the next start pick up
  // everything that is due or whose lease expired.
  onModuleInit(): void {
    this.interval = setInterval(() => {
      void this.runCycle();
    }, CLEANUP_INTERVAL_MS);
    this.interval.unref();

    this.firstRun = setTimeout(() => {
      void this.runCycle();
    }, FIRST_RUN_DELAY_MS);
    this.firstRun.unref();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.interval) clearInterval(this.interval);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  // One cycle. Cycles never overlap inside the same instance; across
  // instances the atomic claim guarantees a job is processed by one worker.
  async runCycle(): Promise<void> {
    if (this.running || this.destroyed) return;
    this.running = true;

    try {
      await this.jobs.failExhausted(new Date(), CLEANUP_MAX_ATTEMPTS);

      for (let i = 0; i < CLEANUP_BATCH_SIZE; i += 1) {
        if (this.destroyed) break;

        const job = await this.jobs.claimNext(
          new Date(),
          CLEANUP_MAX_ATTEMPTS,
          CLEANUP_LEASE_MS,
        );

        if (!job) break;

        await this.processJob(job);
      }
    } catch (error) {
      this.logger.error(`Cleanup cycle failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }

  async processJob(job: PortfolioCleanupJob): Promise<void> {
    const token = job.claimToken;
    if (!token) return;

    let leaseLost = false;

    // Keeps the lease alive during a long Cloudinary operation. Fenced by
    // claimToken: if another worker took over, renewal returns false.
    const renewal = setInterval(() => {
      this.jobs
        .renewLease(
          job._id,
          token,
          new Date(Date.now() + CLEANUP_LEASE_MS),
        )
        .then((ok) => {
          if (!ok) leaseLost = true;
        })
        .catch((error: unknown) => {
          this.logger.warn(`Lease renewal failed: ${String(error)}`);
        });
    }, CLEANUP_LEASE_RENEW_MS);

    try {
      // Missing images are treated as success by CloudinaryService.
      await withTimeout(
        this.cloudinaryService.deleteImage(job.publicId),
        CLEANUP_OPERATION_TIMEOUT_MS,
      );
    } catch (error) {
      clearInterval(renewal);

      // The claim was taken over: do not touch the job.
      if (leaseLost) return;

      const message = String(error).slice(0, 500);

      if (job.attempts >= CLEANUP_MAX_ATTEMPTS) {
        await this.jobs.markFailed(job._id, token, message, new Date());
        this.logger.error(
          `Cleanup job FAILED for "${job.publicId}" after ${job.attempts} attempts`,
        );
      } else {
        await this.jobs.release(
          job._id,
          token,
          new Date(Date.now() + computeBackoffMs(job.attempts)),
          message,
        );
      }

      return;
    }

    clearInterval(renewal);

    // Fenced: a no-op if the lease was lost in the meantime (the image is
    // already gone, so the other worker's attempt is harmless too).
    await this.jobs.complete(job._id, token);
  }
}