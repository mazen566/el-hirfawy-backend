import { Types } from 'mongoose';

// ---------------------------------------------------------------------
// Business constants
// ---------------------------------------------------------------------

export const MAX_PHOTOS_PER_PROJECT = 2;
export const PROJECT_TITLE_MAX_LENGTH = 100;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 1000;
export const REJECTION_REASON_MAX_LENGTH = 1000;

// Safety delay before an orphaned upload is cleaned up (15 minutes).
export const UPLOAD_PENDING_DELAY_MS = 15 * 60 * 1000;

// Maximum number of photos a single Portfolio deletion may handle.
export const MAX_PHOTOS_PER_PORTFOLIO_DELETION = 5000;

// Batch size for bulk writes inside a transaction.
export const BULK_BATCH_SIZE = 500;

// ---------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 50;

export interface PageOptions {
  page?: number;
  limit?: number;
}

export interface PortfolioPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

const toPositiveInt = (value: number | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
};

export function normalizePage(options: PageOptions = {}): {
  page: number;
  limit: number;
  skip: number;
} {
  const page = toPositiveInt(options.page, DEFAULT_PAGE);
  const limit = Math.min(toPositiveInt(options.limit, DEFAULT_LIMIT), MAX_LIMIT);
  return { page, limit, skip: (page - 1) * limit };
}

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

export const toObjectId = (value: Types.ObjectId | string): Types.ObjectId =>
  typeof value === 'string' ? new Types.ObjectId(value) : value;

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: number }).code === 11000
  );
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}