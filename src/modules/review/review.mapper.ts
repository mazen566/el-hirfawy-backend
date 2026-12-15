import type { Types } from 'mongoose';
import type {
  ReviewListItem,
  UserSummary,
} from '../../models/review/review.repository.js';
import type { Review } from '../../models/review/review.schema.js';

export interface PublicReview {
  firstName: string | null;
  rating: number;
  comment: string | null;
  createdAt: Date;
}

const isUserSummary = (value: unknown): value is UserSummary =>
  typeof value === 'object' && value !== null && 'firstName' in value;

const toUserRef = (value: Types.ObjectId | UserSummary | null) => {
  if (value === null) return null;
  if (isUserSummary(value)) {
    return {
      id: value._id,
      firstName: value.firstName ?? null,
      lastName: value.lastName ?? null,
      service: value.service ?? null,
    };
  }
  return { id: value };
};

// Public view: no ids, no last name, no booking.
export const toPublicReview = (review: ReviewListItem): PublicReview => ({
  firstName: isUserSummary(review.customer)
    ? (review.customer.firstName ?? null)
    : null,
  rating: review.rating,
  comment: review.comment ?? null,
  createdAt: review.createdAt,
});

// Response of create/update.
export const toReviewResponse = (review: Review) => ({
  id: review._id,
  bookingId: review.booking,
  providerId: review.provider,
  rating: review.rating,
  comment: review.comment ?? null,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});

// "My reviews" (customer sees only his own).
export const toOwnReview = (review: ReviewListItem) => ({
  id: review._id,
  bookingId: review.booking,
  provider: toUserRef(review.provider),
  rating: review.rating,
  comment: review.comment ?? null,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});

// Admin view: full data.
export const toAdminReview = (review: ReviewListItem) => ({
  id: review._id,
  bookingId: review.booking,
  customer: toUserRef(review.customer),
  provider: toUserRef(review.provider),
  rating: review.rating,
  comment: review.comment ?? null,
  createdAt: review.createdAt,
  updatedAt: review.updatedAt,
});