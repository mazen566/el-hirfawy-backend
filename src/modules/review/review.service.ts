import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection, QueryFilter } from 'mongoose';
import { Types } from 'mongoose';
import { BookingStatus, UserRole } from '../../common/index.js';
import { BookingRepository } from '../../models/index.js';
import { ReviewRepository } from '../../models/review/review.repository.js';
import type { Review } from '../../models/review/review.schema.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { GetReviewsDto, PaginationQueryDto } from './dto/get-review.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import {
  toAdminReview,
  toOwnReview,
  toPublicReview,
  toReviewResponse,
} from './review.mapper.js';

export interface ReviewActor {
  id: string;
  role: UserRole;
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;

@Injectable()
export class ReviewService {
  constructor(
    private readonly reviewRepository: ReviewRepository,
    private readonly bookingRepository: BookingRepository,
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  // ---------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------

  private assertObjectId(id: string, field: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${field}`);
    }
  }

  private resolvePagination(query: PaginationQueryDto) {
    return {
      page: query.page ?? DEFAULT_PAGE,
      limit: query.limit ?? DEFAULT_LIMIT,
    };
  }

  // Runs `work` in one transaction. The caller never touches the session
  // lifecycle; it is always ended, even on failure.
  private async runInTransaction<T>(
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();

    try {
      let result!: T;

      await session.withTransaction(async () => {
        result = await work(session);
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  // Recomputes ratingAvg / ratingCount from the real reviews, inside the
  // same transaction as the change that triggered it.
  private async refreshProviderStats(
    providerId: Types.ObjectId,
    session: ClientSession,
  ) {
    const stats = await this.reviewRepository.getProviderStats(
      providerId,
      session,
    );

    const applied = await this.reviewRepository.applyProviderStats(
      providerId,
      stats,
      session,
    );

    // Throwing aborts the whole transaction (the review is not saved).
    if (!applied) throw new NotFoundException('Provider not found');
  }

  private isDuplicateBookingError(error: unknown): boolean {
    const e = error as {
      code?: number;
      keyPattern?: Record<string, unknown>;
      message?: string;
    };

    if (e?.code !== 11000) return false;
    if (e.keyPattern) return 'booking' in e.keyPattern;

    return typeof e.message === 'string' && e.message.includes('booking');
  }

  private assertCanModify(review: Review, actor: ReviewActor) {
    if (actor.role === UserRole.ADMIN) return;

    if (
      actor.role === UserRole.CUSTOMER &&
      review.customer.toString() === actor.id
    ) {
      return;
    }

    throw new ForbiddenException('You are not allowed to modify this review.');
  }

  // ---------------------------------------------------------------------
  // create
  // ---------------------------------------------------------------------

  async create(customerId: string, dto: CreateReviewDto) {
    this.assertObjectId(customerId, 'Customer ID');
    this.assertObjectId(dto.bookingId, 'Booking ID');

    // Read-only validation outside the transaction.
    const booking = await this.bookingRepository.findById(dto.bookingId);

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (booking.customerId.toString() !== customerId) {
      throw new ForbiddenException('You can only review your own bookings.');
    }

    if (booking.status !== BookingStatus.COMPLETED) {
      throw new ConflictException(
        `Only completed bookings can be reviewed. Current status: ${booking.status}`,
      );
    }

    try {
      const review = await this.runInTransaction(async (session) => {
        // customer and provider come from the booking, never from the body.
        const created = await this.reviewRepository.createInSession(
          {
            booking: booking._id,
            customer: booking.customerId,
            provider: booking.providerId,
            rating: dto.rating,
            comment: dto.comment,
          },
          session,
        );

        await this.refreshProviderStats(booking.providerId, session);

        return created;
      });

      return toReviewResponse(review);
    } catch (error) {
      if (this.isDuplicateBookingError(error)) {
        throw new ConflictException('This booking has already been reviewed.');
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------
  // update / delete (Customer: own review, Admin: any review)
  // ---------------------------------------------------------------------

  async update(reviewId: string, actor: ReviewActor, dto: UpdateReviewDto) {
    this.assertObjectId(reviewId, 'Review ID');

    if (dto.rating === undefined && dto.comment === undefined) {
      throw new BadRequestException(
        'Nothing to update. Provide rating or comment.',
      );
    }

    return this.runInTransaction(async (session) => {
      const existing = await this.reviewRepository.findById(reviewId, session);
      if (!existing) throw new NotFoundException('Review not found');

      this.assertCanModify(existing, actor);

      const changes: { rating?: number; comment?: string } = {};
      if (dto.rating !== undefined) changes.rating = dto.rating;
      if (dto.comment !== undefined) changes.comment = dto.comment;

      const updated = await this.reviewRepository.updateByIdInSession(
        reviewId,
        changes,
        session,
      );

      // Deleted concurrently between the read and the write.
      if (!updated) throw new NotFoundException('Review not found');

      // A comment-only edit cannot change the stats.
      if (dto.rating !== undefined) {
        await this.refreshProviderStats(existing.provider, session);
      }

      return toReviewResponse(updated);
    });
  }

  async remove(reviewId: string, actor: ReviewActor) {
    this.assertObjectId(reviewId, 'Review ID');

    return this.runInTransaction(async (session) => {
      const existing = await this.reviewRepository.findById(reviewId, session);
      if (!existing) throw new NotFoundException('Review not found');

      this.assertCanModify(existing, actor);

      const deleted = await this.reviewRepository.deleteByIdInSession(
        reviewId,
        session,
      );

      if (!deleted) throw new NotFoundException('Review not found');

      await this.refreshProviderStats(existing.provider, session);

      return { message: 'Review deleted successfully' };
    });
  }

  // ---------------------------------------------------------------------
  // reads
  // ---------------------------------------------------------------------

  async getMyReviews(customerId: string, query: PaginationQueryDto) {
    this.assertObjectId(customerId, 'Customer ID');

    const { page, limit } = this.resolvePagination(query);
    const filter: QueryFilter<Review> = {
      customer: new Types.ObjectId(customerId),
    };

    const [data, total] = await Promise.all([
      this.reviewRepository.findPaginated(filter, {
        page,
        limit,
        sortOrder: -1,
        populate: [{ path: 'provider', select: 'firstName lastName service' }],
      }),
      this.reviewRepository.countAll(filter),
    ]);

    return { data: data.map(toOwnReview), total, page, limit };
  }

  async getProviderReviews(providerId: string, query: PaginationQueryDto) {
    this.assertObjectId(providerId, 'Provider ID');

    if (!(await this.reviewRepository.providerExists(providerId))) {
      throw new NotFoundException('Provider not found');
    }

    const { page, limit } = this.resolvePagination(query);
    const filter: QueryFilter<Review> = {
      provider: new Types.ObjectId(providerId),
    };

    const [data, total] = await Promise.all([
      this.reviewRepository.findPaginated(filter, {
        page,
        limit,
        sortOrder: -1,
        populate: [{ path: 'customer', select: 'firstName' }],
      }),
      this.reviewRepository.countAll(filter),
    ]);

    return { data: data.map(toPublicReview), total, page, limit };
  }

  // Computed from the real reviews (not from the stored copy), so it can
  // never drift.
  async getProviderStats(providerId: string) {
    this.assertObjectId(providerId, 'Provider ID');

    if (!(await this.reviewRepository.providerExists(providerId))) {
      throw new NotFoundException('Provider not found');
    }

    const { avg, count } = await this.reviewRepository.getProviderStats(
      new Types.ObjectId(providerId),
    );

    return {
      providerId,
      averageRating: Math.round(avg * 10) / 10,
      totalReviews: count,
    };
  }

  async getAll(query: GetReviewsDto) {
    const { page, limit } = this.resolvePagination(query);

    const filter: QueryFilter<Review> = {
      ...(query.providerId
        ? { provider: new Types.ObjectId(query.providerId) }
        : {}),
      ...(query.rating !== undefined ? { rating: query.rating } : {}),
    };

    const [data, total] = await Promise.all([
      this.reviewRepository.findPaginated(filter, {
        page,
        limit,
        sortOrder: query.order === 'asc' ? 1 : -1,
        populate: [
          { path: 'customer', select: 'firstName lastName' },
          { path: 'provider', select: 'firstName lastName service' },
        ],
      }),
      this.reviewRepository.countAll(filter),
    ]);

    return { data: data.map(toAdminReview), total, page, limit };
  }
}