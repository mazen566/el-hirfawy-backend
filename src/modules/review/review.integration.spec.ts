import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { Types } from 'mongoose';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BookingStatus, UserRole } from '../../common/index.js';
import {
  Booking,
  BookingRepository,
  BookingSchema,
  Customer,
  CustomerSchema,
  Provider,
  ProviderSchema,
  User,
  UserSchema,
} from '../../models/index.js';
import { ReviewRepository } from '../../models/review/review.repository.js';
import { Review, ReviewSchema } from '../../models/review/review.schema.js';
import { ReviewService } from './review.service.js';

// ---------------------------------------------------------------------
// Test-only types and null-safe helpers.
//
// Every value the tests use comes out of these helpers as a plain,
// non-nullable object, so nullability never leaks into the test bodies.
// ---------------------------------------------------------------------

interface TestUser {
  _id: Types.ObjectId;
  firstName: string;
}

interface TestBooking {
  _id: Types.ObjectId;
}

interface TestActor {
  id: string;
  role: UserRole;
}

interface TestSetup {
  customer: TestUser;
  provider: TestUser;
  customerId: string;
  actor: TestActor;
}

// Returns the value, or fails loudly. Used for anything that may be
// null/undefined (query results, array lookups).
const requireValue = <T>(value: T | null | undefined, label: string): T => {
  if (value === null || value === undefined) {
    throw new Error(`${label} is missing`);
  }
  return value;
};

// Narrows `unknown` to ObjectId, or fails loudly.
const toObjectId = (value: unknown, label: string): Types.ObjectId => {
  if (value instanceof Types.ObjectId) return value;
  throw new Error(`${label}: expected an ObjectId`);
};

// Array access that never yields undefined silently.
const at = <T>(items: readonly T[], index: number, label: string): T =>
  requireValue(items[index], `${label}[${index}]`);

// Needs a real replica set (transactions). Runs against an in-memory
// MongoDB only: it never reads MONGODB_URI.
describe('Review integration (MongoMemoryReplSet)', () => {
  let replSet: MongoMemoryReplSet;
  let connection: Connection;
  let userModel: Model<User>;
  let providerModel: Model<Provider>;
  let customerModel: Model<Customer>;
  let bookingModel: Model<Booking>;
  let reviewModel: Model<Review>;
  let reviewRepository: ReviewRepository;
  let service: ReviewService;
  let seq = 0;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      // Optional pin: MONGOMS_VERSION=<mongod version>. Otherwise the
      // library default is used.
      ...(process.env.MONGOMS_VERSION
        ? { binary: { version: process.env.MONGOMS_VERSION } }
        : {}),
    });

    connection = await mongoose
      .createConnection(replSet.getUri(), { dbName: 'review_integration' })
      .asPromise();

    // Same registration as UserMongoModule, on the same connection the
    // repository receives. Explicit generics keep the types aligned with
    // the Nest schema classes.
    userModel = connection.model<User>(User.name, UserSchema);
    providerModel = userModel.discriminator<Provider>(
      Provider.name,
      ProviderSchema,
    );
    customerModel = userModel.discriminator<Customer>(
      Customer.name,
      CustomerSchema,
    );
    bookingModel = connection.model<Booking>(Booking.name, BookingSchema);
    reviewModel = connection.model<Review>(Review.name, ReviewSchema);

    await Promise.all([
      userModel.init(),
      bookingModel.init(),
      reviewModel.init(),
    ]);

    reviewRepository = new ReviewRepository(reviewModel, connection);
    service = new ReviewService(
      reviewRepository,
      new BookingRepository(bookingModel),
      connection,
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      reviewModel.deleteMany({}),
      bookingModel.deleteMany({}),
      userModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await connection?.close();
    await replSet?.stop();
  });

  // ------------------------- helpers -------------------------

  // `new Model(...).save()` resolves to the saved document (never null),
  // and the result is immediately converted to a plain TestUser, so no
  // caller ever sees a nullable document.
  const makeUser = async (kind: 'Provider' | 'Customer'): Promise<TestUser> => {
    seq += 1;
    const fields = {
      firstName: `${kind}${seq}`,
      lastName: 'Test',
      email: `${kind.toLowerCase()}${seq}@test.com`,
      phone: `+2010${String(seq).padStart(8, '0')}`,
      dateOfBirth: new Date('2000-01-01'),
      password: 'hashed',
    };

    const saved =
      kind === 'Provider'
        ? await new providerModel(fields).save()
        : await new customerModel(fields).save();

    return {
      _id: toObjectId(saved._id, `${kind} _id`),
      firstName: saved.firstName,
    };
  };

  const makeBooking = async (
    customerId: Types.ObjectId,
    providerId: Types.ObjectId,
    status: BookingStatus = BookingStatus.COMPLETED,
  ): Promise<TestBooking> => {
    const saved = await new bookingModel({
      offerId: new Types.ObjectId(),
      serviceRequestId: new Types.ObjectId(),
      customerId,
      providerId,
      agreedPricePiastres: 20000,
      platformFeeRate: 0.15,
      platformFeeAmountPiastres: 3000,
      status,
      appointmentDate: '2025-12-25',
      appointmentTime: '14:30',
    }).save();

    return { _id: toObjectId(saved._id, 'Booking _id') };
  };

  const providerStats = async (id: Types.ObjectId) => {
    const stored = requireValue(
      await providerModel.findById(id).lean(),
      'Provider in the test database',
    );
    return { avg: stored.ratingAvg, count: stored.ratingCount };
  };

  const setup = async (): Promise<TestSetup> => {
    const customer = await makeUser('Customer');
    const provider = await makeUser('Provider');

    return {
      customer,
      provider,
      customerId: customer._id.toString(),
      actor: { id: customer._id.toString(), role: UserRole.CUSTOMER },
    };
  };

  // ------------------------- tests -------------------------

  it('has the partial unique index on booking', async () => {
    const indexes = await reviewModel.collection.indexes();
    const index = requireValue(
      indexes.find((i) => i.name === 'booking_1'),
      'booking_1 index',
    );

    expect(index.unique).toBe(true);
    expect(index.partialFilterExpression).toBeDefined();
  });

  it('resolves the Provider model lazily from the same connection', async () => {
    const { provider } = await setup();

    expect(await reviewRepository.providerExists(provider._id)).toBe(true);
    expect(await reviewRepository.providerExists(new Types.ObjectId())).toBe(
      false,
    );
  });

  it('saves the review and the provider stats together', async () => {
    const { customer, provider, customerId } = await setup();
    const booking = await makeBooking(customer._id, provider._id);

    await service.create(customerId, {
      bookingId: booking._id.toString(),
      rating: 5,
      comment: 'great',
    });

    expect(await reviewModel.countDocuments({ booking: booking._id })).toBe(1);
    expect(await providerStats(provider._id)).toEqual({ avg: 5, count: 1 });
  });

  it('averages several reviews of the same provider', async () => {
    const { customer, provider, customerId } = await setup();
    const b1 = await makeBooking(customer._id, provider._id);
    const b2 = await makeBooking(customer._id, provider._id);

    await service.create(customerId, { bookingId: b1._id.toString(), rating: 5 });
    await service.create(customerId, { bookingId: b2._id.toString(), rating: 3 });

    expect(await providerStats(provider._id)).toEqual({ avg: 4, count: 2 });
  });

  it('rejects a duplicate booking review and leaves stats untouched', async () => {
    const { customer, provider, customerId } = await setup();
    const booking = await makeBooking(customer._id, provider._id);
    const dto = { bookingId: booking._id.toString(), rating: 5 };

    await service.create(customerId, dto);

    await expect(
      service.create(customerId, { ...dto, rating: 1 }),
    ).rejects.toThrow(ConflictException);
    expect(await reviewModel.countDocuments({ booking: booking._id })).toBe(1);
    expect(await providerStats(provider._id)).toEqual({ avg: 5, count: 1 });
  });

  it('lets exactly one of two concurrent creates for the same booking win', async () => {
    const { customer, provider, customerId } = await setup();
    const booking = await makeBooking(customer._id, provider._id);
    const dto = { bookingId: booking._id.toString(), rating: 4 };

    const results = await Promise.allSettled([
      service.create(customerId, dto),
      service.create(customerId, dto),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);

    const rejected = requireValue(
      results.find((r): r is PromiseRejectedResult => r.status === 'rejected'),
      'rejected create',
    );
    expect(rejected.reason).toBeInstanceOf(ConflictException);

    expect(await reviewModel.countDocuments({ booking: booking._id })).toBe(1);
    expect(await providerStats(provider._id)).toEqual({ avg: 4, count: 1 });
  });

  it('keeps stats exact when many customers review the same provider at once', async () => {
    const provider = await makeUser('Provider');
    const customers: TestUser[] = await Promise.all(
      Array.from({ length: 5 }, () => makeUser('Customer')),
    );
    const bookings: TestBooking[] = await Promise.all(
      customers.map((c) => makeBooking(c._id, provider._id)),
    );

    await Promise.all(
      customers.map((c, i) =>
        service.create(c._id.toString(), {
          bookingId: at(bookings, i, 'bookings')._id.toString(),
          rating: i + 1, // 1..5 => avg 3
        }),
      ),
    );

    expect(await providerStats(provider._id)).toEqual({ avg: 3, count: 5 });
  });

  it('rolls the review back when the stats update fails (create)', async () => {
    const { customer, provider, customerId } = await setup();
    const booking = await makeBooking(customer._id, provider._id);

    vi.spyOn(reviewRepository, 'applyProviderStats').mockRejectedValueOnce(
      new Error('stats failure'),
    );

    await expect(
      service.create(customerId, {
        bookingId: booking._id.toString(),
        rating: 5,
      }),
    ).rejects.toThrow('stats failure');

    expect(await reviewModel.countDocuments({})).toBe(0);
    expect(await providerStats(provider._id)).toEqual({ avg: 0, count: 0 });
  });

  it('rolls the review back when the provider does not exist', async () => {
    const customer = await makeUser('Customer');
    const booking = await makeBooking(customer._id, new Types.ObjectId());

    await expect(
      service.create(customer._id.toString(), {
        bookingId: booking._id.toString(),
        rating: 5,
      }),
    ).rejects.toThrow(NotFoundException);

    expect(await reviewModel.countDocuments({})).toBe(0);
  });

  it('does not review a booking that is not completed', async () => {
    const { customer, provider, customerId } = await setup();
    const booking = await makeBooking(
      customer._id,
      provider._id,
      BookingStatus.IN_PROGRESS,
    );

    await expect(
      service.create(customerId, {
        bookingId: booking._id.toString(),
        rating: 5,
      }),
    ).rejects.toThrow(ConflictException);

    expect(await reviewModel.countDocuments({})).toBe(0);
  });

  it('updates a review, refreshes stats, and rolls back on failure', async () => {
    const { customer, provider, customerId, actor } = await setup();
    const booking = await makeBooking(customer._id, provider._id);
    const created = await service.create(customerId, {
      bookingId: booking._id.toString(),
      rating: 5,
    });
    const reviewId = created.id.toString();

    await service.update(reviewId, actor, { rating: 2 });
    expect(await providerStats(provider._id)).toEqual({ avg: 2, count: 1 });

    vi.spyOn(reviewRepository, 'applyProviderStats').mockRejectedValueOnce(
      new Error('stats failure'),
    );

    await expect(
      service.update(reviewId, actor, { rating: 5 }),
    ).rejects.toThrow('stats failure');

    const stored = requireValue(
      await reviewModel.findById(reviewId).lean(),
      'Review after a failed update',
    );
    expect(stored.rating).toBe(2); // rolled back
    expect(await providerStats(provider._id)).toEqual({ avg: 2, count: 1 });
  });

  it('deletes a review, writes 0/0 for the last one, and allows re-reviewing', async () => {
    const { customer, provider, customerId, actor } = await setup();
    const booking = await makeBooking(customer._id, provider._id);
    const dto = { bookingId: booking._id.toString(), rating: 4 };

    const created = await service.create(customerId, dto);
    await service.remove(created.id.toString(), actor);

    expect(await reviewModel.countDocuments({})).toBe(0);
    expect(await providerStats(provider._id)).toEqual({ avg: 0, count: 0 });

    // Same booking can be reviewed again after a hard delete.
    await service.create(customerId, { ...dto, rating: 2 });
    expect(await providerStats(provider._id)).toEqual({ avg: 2, count: 1 });
  });

  it('rolls the delete back when the stats update fails', async () => {
    const { customer, provider, customerId, actor } = await setup();
    const booking = await makeBooking(customer._id, provider._id);
    const created = await service.create(customerId, {
      bookingId: booking._id.toString(),
      rating: 4,
    });

    vi.spyOn(reviewRepository, 'applyProviderStats').mockRejectedValueOnce(
      new Error('stats failure'),
    );

    await expect(service.remove(created.id.toString(), actor)).rejects.toThrow(
      'stats failure',
    );

    expect(await reviewModel.countDocuments({})).toBe(1); // still there
    expect(await providerStats(provider._id)).toEqual({ avg: 4, count: 1 });
  });

  it('enforces ownership and admin rights', async () => {
    const { customer, provider, customerId } = await setup();
    const other = await makeUser('Customer');
    const booking = await makeBooking(customer._id, provider._id);
    const created = await service.create(customerId, {
      bookingId: booking._id.toString(),
      rating: 4,
    });
    const reviewId = created.id.toString();

    await expect(
      service.update(
        reviewId,
        { id: other._id.toString(), role: UserRole.CUSTOMER },
        { rating: 1 },
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.remove(reviewId, {
        id: other._id.toString(),
        role: UserRole.CUSTOMER,
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.remove(reviewId, {
        id: provider._id.toString(),
        role: UserRole.PROVIDER,
      }),
    ).rejects.toThrow(ForbiddenException);

    const admin: TestActor = {
      id: new Types.ObjectId().toString(),
      role: UserRole.ADMIN,
    };
    await service.update(reviewId, admin, { rating: 1, comment: 'edited' });
    expect(await providerStats(provider._id)).toEqual({ avg: 1, count: 1 });

    await service.remove(reviewId, admin);
    expect(await providerStats(provider._id)).toEqual({ avg: 0, count: 0 });
  });

  it('lists public reviews newest first with pagination and no private data', async () => {
    const provider = await makeUser('Provider');
    const customers: TestUser[] = await Promise.all(
      Array.from({ length: 3 }, () => makeUser('Customer')),
    );

    for (const [i, c] of customers.entries()) {
      const booking = await makeBooking(c._id, provider._id);
      await service.create(c._id.toString(), {
        bookingId: booking._id.toString(),
        rating: i + 1,
      });
      await new Promise((r) => setTimeout(r, 15)); // distinct createdAt
    }

    const page1 = await service.getProviderReviews(provider._id.toString(), {
      page: 1,
      limit: 2,
    });
    const page2 = await service.getProviderReviews(provider._id.toString(), {
      page: 2,
      limit: 2,
    });

    expect(page1.total).toBe(3);
    expect(page1.data.map((r) => r.rating)).toEqual([3, 2]); // newest first
    expect(page2.data.map((r) => r.rating)).toEqual([1]);

    const newest = at(page1.data, 0, 'page1.data');
    expect(Object.keys(newest).sort()).toEqual([
      'comment',
      'createdAt',
      'firstName',
      'rating',
    ]);
    expect(newest.firstName).toBe(at(customers, 2, 'customers').firstName);

    await expect(
      service.getProviderReviews(new Types.ObjectId().toString(), {}),
    ).rejects.toThrow(NotFoundException);
  });

  it('computes provider stats from the real reviews', async () => {
    const { customer, provider, customerId } = await setup();
    const b1 = await makeBooking(customer._id, provider._id);
    const b2 = await makeBooking(customer._id, provider._id);

    await service.create(customerId, { bookingId: b1._id.toString(), rating: 5 });
    await service.create(customerId, { bookingId: b2._id.toString(), rating: 4 });

    expect(await service.getProviderStats(provider._id.toString())).toEqual({
      providerId: provider._id.toString(),
      averageRating: 4.5,
      totalReviews: 2,
    });
  });
});