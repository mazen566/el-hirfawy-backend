import { BadRequestException, ConflictException } from '@nestjs/common';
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
import {
  CleanupJobReason,
  CleanupJobStatus,
  PortfolioStatus,
  VerificationStatus,
} from '../../common/index.js';
import {
  PortfolioCleanupJob,
  PortfolioCleanupJobRepository,
  PortfolioCleanupJobSchema,
  PortfolioProject,
  PortfolioProjectRepository,
  PortfolioProjectSchema,
  Provider,
  ProviderPortfolio,
  ProviderPortfolioRepository,
  ProviderPortfolioSchema,
  ProviderSchema,
  User,
  UserSchema,
} from '../../models/index.js';
import {
  CLEANUP_LEASE_MS,
  CLEANUP_MAX_ATTEMPTS,
  PortfolioCleanupService,
} from './portfolio-cleanup.service.js';
import { assertTransactionsSupported } from './mongo-topology.check.js';
import { ProviderPortfolioService } from './provider-portfolio.service.js';

const requireValue = <T>(value: T | null | undefined, label: string): T => {
  if (value === null || value === undefined) {
    throw new Error(`${label} is missing`);
  }
  return value;
};

const photo = (id: string) => ({
  public_id: id,
  secure_url: `https://cdn/${id}`,
});

// Needs a real replica set (transactions). In-memory only: never reads
// MONGODB_URI.
describe('Provider Portfolio integration (MongoMemoryReplSet)', () => {
  let replSet: MongoMemoryReplSet;
  let connection: Connection;
  let userModel: Model<User>;
  let providerModel: Model<Provider>;
  let portfolioModel: Model<ProviderPortfolio>;
  let projectModel: Model<PortfolioProject>;
  let jobModel: Model<PortfolioCleanupJob>;
  let portfolios: ProviderPortfolioRepository;
  let projects: PortfolioProjectRepository;
  let jobs: PortfolioCleanupJobRepository;
  let service: ProviderPortfolioService;
  let seq = 0;

  const cloudinary = {
    uploadImage: vi.fn(),
    deleteImage: vi.fn(),
  };

  beforeAll(async () => {
   replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  instanceOpts: [{ launchTimeout: 60000 }],
      ...(process.env.MONGOMS_VERSION
        ? { binary: { version: process.env.MONGOMS_VERSION } }
        : {}),
    });

    connection = await mongoose
      .createConnection(replSet.getUri(), { dbName: 'portfolio_integration' })
      .asPromise();

    userModel = connection.model<User>(User.name, UserSchema);
    providerModel = userModel.discriminator<Provider>(
      Provider.name,
      ProviderSchema,
    );
    portfolioModel = connection.model<ProviderPortfolio>(
      ProviderPortfolio.name,
      ProviderPortfolioSchema,
    );
    projectModel = connection.model<PortfolioProject>(
      PortfolioProject.name,
      PortfolioProjectSchema,
    );
    jobModel = connection.model<PortfolioCleanupJob>(
      PortfolioCleanupJob.name,
      PortfolioCleanupJobSchema,
    );

    await Promise.all([
      userModel.init(),
      portfolioModel.init(),
      projectModel.init(),
      jobModel.init(),
    ]);

    portfolios = new ProviderPortfolioRepository(portfolioModel, connection);
    projects = new PortfolioProjectRepository(projectModel);
    jobs = new PortfolioCleanupJobRepository(jobModel);

    const providerRepository = {
      getOne: async (filter: { _id: string }) =>
        providerModel.findOne({ _id: filter._id }).lean(),
    };

    service = new ProviderPortfolioService(
      portfolios,
      projects,
      jobs,
      providerRepository as never,
      cloudinary as never,
      connection,
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    cloudinary.uploadImage.mockReset();
    cloudinary.deleteImage.mockReset();
    await Promise.all([
      portfolioModel.deleteMany({}),
      projectModel.deleteMany({}),
      jobModel.deleteMany({}),
      userModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await connection?.close();
    await replSet?.stop();
  });

  // ------------------------- helpers -------------------------

  const makeProvider = async (
    verificationStatus = VerificationStatus.APPROVED,
  ): Promise<Types.ObjectId> => {
    seq += 1;
    const saved = await new providerModel({
      firstName: `Provider${seq}`,
      lastName: 'Test',
      email: `p${seq}@test.com`,
      phone: `+2010${String(seq).padStart(8, '0')}`,
      dateOfBirth: new Date('1990-01-01'),
      password: 'hashed',
      service: 'Plumbing',
      verificationStatus,
    }).save();
    return saved._id as Types.ObjectId;
  };

  // Creates a project directly through the repositories (no Cloudinary).
  const makeProject = async (
    providerId: Types.ObjectId,
    photoIds: string[] = [],
  ) => {
    const session = await connection.startSession();
    try {
      let result!: { portfolioId: Types.ObjectId; projectId: Types.ObjectId };
      await session.withTransaction(async () => {
        const portfolio = await portfolios.ensureForProvider(
          providerId,
          session,
        );
        const project = await projects.createProject(
          {
            portfolio: portfolio._id,
            provider: providerId,
            title: 'Title',
            description: 'Description',
            photos: photoIds.map(photo),
          },
          session,
        );
        await portfolios.markContentChanged(portfolio._id, session);
        result = {
          portfolioId: portfolio._id,
          projectId: project._id as Types.ObjectId,
        };
      });
      return result;
    } finally {
      await session.endSession();
    }
  };

  const approve = (portfolioId: Types.ObjectId, expectedVersion: number) =>
    service.approvePortfolio(
      portfolioId.toString(),
      { expectedVersion },
      new Types.ObjectId().toString(),
    );

  const version = async (portfolioId: Types.ObjectId) =>
    requireValue(await portfolios.findById(portfolioId), 'portfolio')
      .contentVersion;

  // ------------------------- startup check -------------------------

  describe('replica set startup check', () => {
    it('accepts the real replica set', async () => {
      const hello = (await connection.db!
        .admin()
        .command({ hello: 1 })) as Record<string, unknown>;
      expect(() => assertTransactionsSupported(hello)).not.toThrow();
    });

    it('rejects a standalone server with a clear message', () => {
      expect(() => assertTransactionsSupported({ isWritablePrimary: true })).toThrow(
        /requires MongoDB transactions/,
      );
    });

    it('accepts a sharded cluster (mongos)', () => {
      expect(() => assertTransactionsSupported({ msg: 'isdbgrid' })).not.toThrow();
    });
  });

  // ------------------------- schema & indexes -------------------------

  describe('indexes', () => {
    it('has the unique provider index on provider_portfolios', async () => {
      const indexes = await portfolioModel.collection.indexes();
      const unique = requireValue(
        indexes.find((i) => i.name === 'provider_1'),
        'provider_1',
      );
      expect(unique.unique).toBe(true);
      expect(indexes.map((i) => i.name)).toEqual(
        expect.arrayContaining(['status_1_createdAt_1__id_1', 'createdAt_1__id_1']),
      );
    });

    it('has the portfolio list index on portfolio_projects', async () => {
      const indexes = await projectModel.collection.indexes();
      expect(indexes.map((i) => i.name)).toContain('portfolio_1_createdAt_1__id_1');
    });

    it('has the unique publicId index and claim indexes on cleanup jobs', async () => {
      const indexes = await jobModel.collection.indexes();
      const names = indexes.map((i) => i.name);
      expect(requireValue(indexes.find((i) => i.name === 'publicId_1'), 'publicId_1').unique).toBe(true);
      expect(names).toEqual(
        expect.arrayContaining([
          'status_1_nextAttemptAt_1',
          'status_1_leaseUntil_1',
          'status_1_failedAt_-1__id_-1',
        ]),
      );
    });

    it('serves the project page query with an index scan', async () => {
      const { portfolioId } = await makeProject(await makeProvider());
      const plan = await projectModel
        .find({ portfolio: portfolioId })
        .sort({ createdAt: 1, _id: 1 })
        .explain('queryPlanner');
      expect(JSON.stringify(plan)).toContain('IXSCAN');
    });

    it('enforces one portfolio per provider', async () => {
      const providerId = await makeProvider();
      await portfolioModel.create({ provider: providerId });
      await expect(portfolioModel.create({ provider: providerId })).rejects.toThrow();
    });
  });

  // ------------------------- projects & photos -------------------------

  describe('projects', () => {
    it('creates 30 projects for one provider without any cap', async () => {
      const providerId = await makeProvider();
      let portfolioId!: Types.ObjectId;

      for (let i = 0; i < 30; i += 1) {
        ({ portfolioId } = await makeProject(providerId));
      }

      expect(await projects.countByPortfolio(portfolioId)).toBe(30);
      expect(await portfolioModel.countDocuments({ provider: providerId })).toBe(1);
    });

    it('creates the portfolio once under concurrent first creation', async () => {
      const providerId = await makeProvider();

      await Promise.allSettled([
        makeProject(providerId),
        makeProject(providerId),
        makeProject(providerId),
      ]);

      expect(await portfolioModel.countDocuments({ provider: providerId })).toBe(1);
    });

    it('allows a project with zero photos', async () => {
      const { projectId } = await makeProject(await makeProvider(), []);
      const stored = requireValue(await projectModel.findById(projectId).lean(), 'project');
      expect(stored.photos).toEqual([]);
    });

    it('lets exactly one of two concurrent 1-photo additions win on a project that has 1 photo', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a']);

      const results = await Promise.all([
        projects.addPhotos(projectId, providerId, [photo('b')]),
        projects.addPhotos(projectId, providerId, [photo('c')]),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      const stored = requireValue(await projectModel.findById(projectId).lean(), 'project');
      expect(stored.photos).toHaveLength(2);
    });

    it('applies the 2-photo cap per project, not per portfolio', async () => {
      const providerId = await makeProvider();
      const first = await makeProject(providerId);
      const second = await makeProject(providerId);

      expect(await projects.addPhotos(first.projectId, providerId, [photo('a'), photo('b')])).not.toBeNull();
      // First project is now full:
      expect(await projects.addPhotos(first.projectId, providerId, [photo('c')])).toBeNull();
      // The second project is independent and still accepts two photos:
      expect(await projects.addPhotos(second.projectId, providerId, [photo('d'), photo('e')])).not.toBeNull();
    });

    it('rejects 2 photos when the project already has 1', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a']);
      expect(await projects.addPhotos(projectId, providerId, [photo('b'), photo('c')])).toBeNull();
    });

    it('does not let another provider touch a project or photo', async () => {
      const owner = await makeProvider();
      const stranger = await makeProvider();
      const { projectId } = await makeProject(owner, ['a']);

      expect(await projects.addPhotos(projectId, stranger, [photo('x')])).toBeNull();
      expect(await projects.removePhoto(projectId, stranger, 'a')).toBeNull();
      expect(await projects.updateOwned(projectId, stranger, { title: 'hack' })).toBeNull();
      expect(await projects.deleteOwned(projectId, stranger)).toBeNull();
    });

    it('removePhoto only matches a photo of the given project', async () => {
      const providerId = await makeProvider();
      const one = await makeProject(providerId, ['a']);
      const two = await makeProject(providerId, ['b']);

      expect(await projects.removePhoto(one.projectId, providerId, 'b')).toBeNull();
      const removed = await projects.removePhoto(two.projectId, providerId, 'b');
      expect(removed?.photos).toEqual([]);
      const untouched = requireValue(await projectModel.findById(one.projectId).lean(), 'project');
      expect(untouched.photos).toHaveLength(1);
    });
  });

  // ------------------------- pagination -------------------------

  describe('project pagination', () => {
    it('is deterministic, bounded, and isolated per portfolio', async () => {
      const providerId = await makeProvider();
      const other = await makeProvider();
      let portfolioId!: Types.ObjectId;

      for (let i = 0; i < 7; i += 1) {
        ({ portfolioId } = await makeProject(providerId));
      }
      await makeProject(other);

      const p1 = await projects.findPage(portfolioId, { page: 1, limit: 3 });
      const p2 = await projects.findPage(portfolioId, { page: 2, limit: 3 });
      const p3 = await projects.findPage(portfolioId, { page: 3, limit: 3 });
      const p9 = await projects.findPage(portfolioId, { page: 9, limit: 3 });

      expect(p1.total).toBe(7);
      expect([p1.items.length, p2.items.length, p3.items.length]).toEqual([3, 3, 1]);
      expect(p9.items).toEqual([]);

      const ids = [...p1.items, ...p2.items, ...p3.items].map((p) => p._id.toString());
      expect(new Set(ids).size).toBe(7);
      const sorted = [...ids].sort();
      expect(ids).toEqual(sorted); // ascending by creation order (ObjectId is monotonic here)
    });

    it('caps limit at 50 and defaults to 10', async () => {
      const providerId = await makeProvider();
      await makeProject(providerId);
      const { portfolioId } = await makeProject(providerId);

      expect((await projects.findPage(portfolioId, { limit: 999 })).limit).toBe(50);
      expect((await projects.findPage(portfolioId, {})).limit).toBe(10);
    });
  });

  // ------------------------- content versioning -------------------------

  describe('content changes', () => {
    it('resets to PENDING, clears review data, and bumps the version', async () => {
      const providerId = await makeProvider();
      const { portfolioId } = await makeProject(providerId, ['a']);

      await approve(portfolioId, await version(portfolioId));
      expect((await portfolios.findById(portfolioId))?.status).toBe(PortfolioStatus.APPROVED);

      const before = await version(portfolioId);
      const session = await connection.startSession();
      await session.withTransaction(async () => {
        await portfolios.markContentChanged(portfolioId, session);
      });
      await session.endSession();

      const after = requireValue(await portfolios.findById(portfolioId), 'portfolio');
      expect(after.status).toBe(PortfolioStatus.PENDING);
      expect(after.contentVersion).toBe(before + 1);
      expect(after.reviewedAt).toBeUndefined();
      expect(after.reviewedBy).toBeUndefined();
      expect(after.rejectionReason).toBeUndefined();
    });

    it('rolls the whole transaction back when markContentChanged fails', async () => {
      const providerId = await makeProvider();
      const { projectId, portfolioId } = await makeProject(providerId);
      const before = await version(portfolioId);

      vi.spyOn(portfolios, 'markContentChanged').mockRejectedValueOnce(new Error('boom'));
      vi.spyOn(providerModel, 'findOne'); // provider lookup stays real

      cloudinary.uploadImage.mockResolvedValue({ public_id: 'new', secure_url: 'u' });

      await expect(
        service.updateProject(providerId.toString(), projectId.toString(), { title: 'Changed' }),
      ).rejects.toThrow('boom');

      const stored = requireValue(await projectModel.findById(projectId).lean(), 'project');
      expect(stored.title).toBe('Title'); // update rolled back
      expect(await version(portfolioId)).toBe(before);
    });
  });

  // ------------------------- approve / reject -------------------------

  describe('approve / reject', () => {
    it('approves a valid portfolio', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      const result = await approve(portfolioId, await version(portfolioId));
      expect(result.status).toBe(PortfolioStatus.APPROVED);
      expect(result.reviewedAt).toBeInstanceOf(Date);
    });

    it('409 for a stale expectedVersion (approve and reject)', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      const stale = (await version(portfolioId)) - 1;

      await expect(approve(portfolioId, stale)).rejects.toThrow(ConflictException);
      await expect(
        service.rejectPortfolio(
          portfolioId.toString(),
          { reason: 'no', expectedVersion: stale },
          new Types.ObjectId().toString(),
        ),
      ).rejects.toThrow(ConflictException);
      expect((await portfolios.findById(portfolioId))?.status).toBe(PortfolioStatus.PENDING);
    });

    it('400 when the portfolio has no projects', async () => {
      const providerId = await makeProvider();
      const portfolio = await portfolios.ensureForProvider(providerId);
      await expect(approve(portfolio._id, 0)).rejects.toThrow(BadRequestException);
    });

    it('400 when a project has no photos, then succeeds after a photo is added', async () => {
      const providerId = await makeProvider();
      const { portfolioId, projectId } = await makeProject(providerId, []);

      await expect(approve(portfolioId, await version(portfolioId))).rejects.toThrow(
        /without photos/,
      );

      const session = await connection.startSession();
      await session.withTransaction(async () => {
        await projects.addPhotos(projectId, providerId, [photo('a')], session);
        await portfolios.markContentChanged(portfolioId, session);
      });
      await session.endSession();

      const result = await approve(portfolioId, await version(portfolioId));
      expect(result.status).toBe(PortfolioStatus.APPROVED);
    });

    it('rejects with a reason and stores it', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      const result = await service.rejectPortfolio(
        portfolioId.toString(),
        { reason: 'Blurry photos', expectedVersion: await version(portfolioId) },
        new Types.ObjectId().toString(),
      );
      expect(result.status).toBe(PortfolioStatus.REJECTED);
      expect(result.rejectionReason).toBe('Blurry photos');
    });

    it('409 when approving a portfolio that is no longer PENDING', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      const v = await version(portfolioId);
      await approve(portfolioId, v);
      await expect(approve(portfolioId, v)).rejects.toThrow(ConflictException);
    });

    it('never leaves APPROVED content that was not reviewed (approve vs concurrent change)', async () => {
      for (let round = 0; round < 5; round += 1) {
        const providerId = await makeProvider();
        const { portfolioId, projectId } = await makeProject(providerId, ['a']);
        const expected = await version(portfolioId);

        const change = (async () => {
          const session = await connection.startSession();
          try {
            await session.withTransaction(async () => {
              await projects.updateOwned(projectId, providerId, { title: `Changed${round}` }, session);
              await portfolios.markContentChanged(portfolioId, session);
            });
          } finally {
            await session.endSession();
          }
        })();

        const [approveResult] = await Promise.allSettled([approve(portfolioId, expected), change]);

        const final = requireValue(await portfolios.findById(portfolioId), 'portfolio');
        const project = requireValue(await projectModel.findById(projectId).lean(), 'project');

        // The content always changed, so the portfolio must end up PENDING
        // (change after approval) or the approval must have failed with 409.
        expect(final.status).toBe(PortfolioStatus.PENDING);
        expect(project.title).toBe(`Changed${round}`);
        if (approveResult.status === 'rejected') {
          expect(approveResult.reason).toBeInstanceOf(ConflictException);
        }
      }
    });
  });

  // ------------------------- visibility -------------------------

  describe('customer visibility', () => {
    const approvedPortfolioOf = async (verification: VerificationStatus) => {
      const providerId = await makeProvider(verification);
      const { portfolioId } = await makeProject(providerId, ['a']);
      await approve(portfolioId, await version(portfolioId));
      return { providerId, portfolioId };
    };

    it('shows APPROVED portfolio + APPROVED provider', async () => {
      const { providerId, portfolioId } = await approvedPortfolioOf(VerificationStatus.APPROVED);

      expect(await portfolios.findVisibleById(portfolioId)).not.toBeNull();
      expect(await portfolios.findVisibleByProvider(providerId)).not.toBeNull();
      expect((await portfolios.findVisiblePage()).total).toBe(1);
    });

    it.each([VerificationStatus.PENDING, VerificationStatus.REJECTED])(
      'hides an APPROVED portfolio when the provider is %s',
      async (status) => {
        const { providerId, portfolioId } = await approvedPortfolioOf(VerificationStatus.APPROVED);
        await providerModel.updateOne({ _id: providerId }, { verificationStatus: status });

        expect(await portfolios.findVisibleById(portfolioId)).toBeNull();
        expect(await portfolios.findVisibleByProvider(providerId)).toBeNull();
        expect((await portfolios.findVisiblePage()).total).toBe(0);
      },
    );

    it('reappears when the provider becomes APPROVED again, with no portfolio change', async () => {
      const { providerId, portfolioId } = await approvedPortfolioOf(VerificationStatus.APPROVED);
      await providerModel.updateOne({ _id: providerId }, { verificationStatus: VerificationStatus.PENDING });
      expect(await portfolios.findVisibleById(portfolioId)).toBeNull();

      await providerModel.updateOne({ _id: providerId }, { verificationStatus: VerificationStatus.APPROVED });
      expect(await portfolios.findVisibleById(portfolioId)).not.toBeNull();
    });

    it('hides a PENDING portfolio even with an APPROVED provider', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      expect(await portfolios.findVisibleById(portfolioId)).toBeNull();
    });

    it('hides a REJECTED portfolio', async () => {
      const { portfolioId } = await makeProject(await makeProvider(), ['a']);
      await service.rejectPortfolio(
        portfolioId.toString(),
        { reason: 'no', expectedVersion: await version(portfolioId) },
        new Types.ObjectId().toString(),
      );
      expect(await portfolios.findVisibleById(portfolioId)).toBeNull();
    });

    it('paginates the visible list with correct total/page/limit and no projects array', async () => {
      for (let i = 0; i < 3; i += 1) {
        await approvedPortfolioOf(VerificationStatus.APPROVED);
      }
      await makeProject(await makeProvider(), ['a']); // pending: hidden

      const page1 = await portfolios.findVisiblePage({ page: 1, limit: 2 });
      const page2 = await portfolios.findVisiblePage({ page: 2, limit: 2 });

      expect(page1).toMatchObject({ total: 3, page: 1, limit: 2 });
      expect(page1.items).toHaveLength(2);
      expect(page2.items).toHaveLength(1);
      expect(Object.keys(page1.items[0])).not.toContain('projects');
    });

    it('service: customer project pages 404 for hidden portfolios and never expose public_id', async () => {
      const { providerId, portfolioId } = await approvedPortfolioOf(VerificationStatus.APPROVED);

      const page = await service.getVisibleProjectsById(portfolioId.toString(), {});
      expect(JSON.stringify(page)).not.toContain('public_id');
      expect(JSON.stringify(page)).toContain('secure_url');

      await providerModel.updateOne({ _id: providerId }, { verificationStatus: VerificationStatus.REJECTED });
      await expect(service.getVisibleProjectsById(portfolioId.toString(), {})).rejects.toThrow(
        /Portfolio not found/,
      );
      await expect(
        service.getVisibleProjectsByProvider(providerId.toString(), {}),
      ).rejects.toThrow(/Portfolio not found/);
    });
  });

  // ------------------------- deletion & durable cleanup jobs -------------------------

  describe('durable cleanup on deletion', () => {
    it('removing a photo enqueues its cleanup job in the same transaction', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a']);
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await service.removePhoto(providerId.toString(), projectId.toString(), 'a');

      const job = requireValue(await jobModel.findOne({ publicId: 'a' }).lean(), 'job');
      expect(job.reason).toBe(CleanupJobReason.PHOTO_DELETED);
      expect(job.status).toBe(CleanupJobStatus.PENDING);
    });

    it('removes the job when the direct deletion succeeds', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a']);
      cloudinary.deleteImage.mockResolvedValue(undefined);

      await service.removePhoto(providerId.toString(), projectId.toString(), 'a');

      expect(await jobModel.countDocuments({ publicId: 'a' })).toBe(0);
    });

    it('rolls the deletion back when enqueue fails (no data loss without a job)', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a']);
      vi.spyOn(jobs, 'enqueue').mockRejectedValueOnce(new Error('enqueue failed'));

      await expect(
        service.removePhoto(providerId.toString(), projectId.toString(), 'a'),
      ).rejects.toThrow('enqueue failed');

      const stored = requireValue(await projectModel.findById(projectId).lean(), 'project');
      expect(stored.photos).toHaveLength(1);
    });

    it('deleting a project enqueues all its photos', async () => {
      const providerId = await makeProvider();
      const { projectId } = await makeProject(providerId, ['a', 'b']);
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await service.deleteProject(providerId.toString(), projectId.toString());

      expect(await jobModel.countDocuments({ publicId: { $in: ['a', 'b'] } })).toBe(2);
      expect(await projectModel.countDocuments({ _id: projectId })).toBe(0);
    });

    it('deleting a portfolio removes projects + portfolio and enqueues every photo (hard delete)', async () => {
      const providerId = await makeProvider();
      const { portfolioId } = await makeProject(providerId, ['a', 'b']);
      await makeProject(providerId, ['c']);
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await service.deleteMyPortfolio(providerId.toString());

      expect(await portfolioModel.countDocuments({ _id: portfolioId })).toBe(0);
      expect(await projectModel.countDocuments({ portfolio: portfolioId })).toBe(0);
      expect(await jobModel.countDocuments({ publicId: { $in: ['a', 'b', 'c'] } })).toBe(3);
    });

    it('a restricted (pending) provider can still delete the whole portfolio', async () => {
      const providerId = await makeProvider(VerificationStatus.APPROVED);
      await makeProject(providerId, ['a']);
      await providerModel.updateOne({ _id: providerId }, { verificationStatus: VerificationStatus.PENDING });
      cloudinary.deleteImage.mockResolvedValue(undefined);

      await expect(service.deleteMyPortfolio(providerId.toString())).resolves.toBeUndefined();
    });

    it('409 and nothing deleted when a portfolio exceeds 5000 photos', async () => {
      const providerId = await makeProvider();
      const { portfolioId } = await makeProject(providerId);

      // 2501 projects x 2 photos = 5002 photos (bulk insert, test setup only).
      const docs = Array.from({ length: 2501 }, (_v, i) => ({
        portfolio: portfolioId,
        provider: providerId,
        title: `t${i}`,
        description: 'd',
        photos: [photo(`p${i}a`), photo(`p${i}b`)],
      }));
      await projectModel.insertMany(docs);

      await expect(service.deleteMyPortfolio(providerId.toString())).rejects.toThrow(
        ConflictException,
      );

      expect(await portfolioModel.countDocuments({ _id: portfolioId })).toBe(1);
      expect(await projectModel.countDocuments({ portfolio: portfolioId })).toBe(2502);
      expect(await jobModel.countDocuments({})).toBe(0);
    }, 120_000);
  });

  // ------------------------- upload_pending recovery -------------------------

  describe('upload_pending safety net', () => {
    it('pins uploaded photos and removes their upload_pending jobs atomically', async () => {
      const providerId = await makeProvider();
      cloudinary.uploadImage.mockResolvedValue({ public_id: 'up/1', secure_url: 'u' });

      // validateImage needs a real image: use the repositories directly to
      // simulate the committed state instead of the multipart path.
      await jobs.enqueue(['up/1'], CleanupJobReason.UPLOAD_PENDING, undefined, { delayMs: 15 * 60 * 1000 });
      expect(await jobModel.countDocuments({ publicId: 'up/1' })).toBe(1);

      const session = await connection.startSession();
      await session.withTransaction(async () => {
        const portfolio = await portfolios.ensureForProvider(providerId, session);
        await projects.createProject(
          { portfolio: portfolio._id, provider: providerId, title: 't', description: 'd', photos: [photo('up/1')] },
          session,
        );
        await portfolios.markContentChanged(portfolio._id, session);
        await jobs.removeUploadPending(['up/1'], session);
      });
      await session.endSession();

      expect(await jobModel.countDocuments({ publicId: 'up/1' })).toBe(0);
    });

    it('delays the first attempt by 15 minutes', async () => {
      await jobs.enqueue(['up/2'], CleanupJobReason.UPLOAD_PENDING, undefined, { delayMs: 15 * 60 * 1000 });
      const job = requireValue(await jobModel.findOne({ publicId: 'up/2' }).lean(), 'job');
      const delay = job.nextAttemptAt.getTime() - Date.now();
      expect(delay).toBeGreaterThan(14 * 60 * 1000);
      expect(delay).toBeLessThanOrEqual(15 * 60 * 1000);

      expect(await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS)).toBeNull();
    });

    it('removeUploadPending never deletes jobs of other reasons', async () => {
      await jobs.enqueue(['k/1'], CleanupJobReason.PHOTO_DELETED);
      await jobs.removeUploadPending(['k/1']);
      expect(await jobModel.countDocuments({ publicId: 'k/1' })).toBe(1);
    });
  });

  // ------------------------- cleanup worker (repository level) -------------------------

  describe('cleanup jobs', () => {
    const seed = (publicId: string, overrides: Record<string, unknown> = {}) =>
      jobModel.create({
        publicId,
        reason: CleanupJobReason.PHOTO_DELETED,
        status: CleanupJobStatus.PENDING,
        attempts: 0,
        nextAttemptAt: new Date(Date.now() - 1000),
        ...overrides,
      });

    it('enqueue is idempotent per publicId', async () => {
      await jobs.enqueue(['x', 'x'], CleanupJobReason.PHOTO_DELETED);
      await jobs.enqueue(['x'], CleanupJobReason.PROJECT_DELETED);
      expect(await jobModel.countDocuments({ publicId: 'x' })).toBe(1);
    });

    it('claims atomically: only one of two concurrent workers gets the job', async () => {
      await seed('c1');
      const now = new Date();

      const [a, b] = await Promise.all([
        jobs.claimNext(now, CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
        jobs.claimNext(now, CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
      ]);

      expect([a, b].filter(Boolean)).toHaveLength(1);
      const claimed = requireValue(a ?? b, 'claimed');
      expect(claimed.status).toBe(CleanupJobStatus.PROCESSING);
      expect(claimed.attempts).toBe(1);
      expect(claimed.claimToken).toBeTruthy();
    });

    it('recovers a job whose lease expired', async () => {
      await seed('c2', {
        status: CleanupJobStatus.PROCESSING,
        attempts: 2,
        leaseUntil: new Date(Date.now() - 1000),
        claimToken: 'old-token',
      });

      const claimed = requireValue(
        await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
        'claimed',
      );
      expect(claimed.attempts).toBe(3);
      expect(claimed.claimToken).not.toBe('old-token');
    });

    it('never claims a job at the maximum attempts', async () => {
      await seed('c3', { attempts: CLEANUP_MAX_ATTEMPTS });
      await seed('c4', {
        status: CleanupJobStatus.PROCESSING,
        attempts: CLEANUP_MAX_ATTEMPTS,
        leaseUntil: new Date(Date.now() - 1000),
        claimToken: 'x',
      });

      expect(await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS)).toBeNull();
    });

    it('sweeps exhausted PROCESSING (expired lease) and PENDING jobs to FAILED', async () => {
      await seed('s1', {
        status: CleanupJobStatus.PROCESSING,
        attempts: CLEANUP_MAX_ATTEMPTS,
        leaseUntil: new Date(Date.now() - 1000),
        claimToken: 'x',
      });
      await seed('s2', { attempts: CLEANUP_MAX_ATTEMPTS });
      await seed('s3', {
        status: CleanupJobStatus.PROCESSING,
        attempts: CLEANUP_MAX_ATTEMPTS,
        leaseUntil: new Date(Date.now() + 60_000),
        claimToken: 'live',
      });

      const swept = await jobs.failExhausted(new Date(), CLEANUP_MAX_ATTEMPTS);

      expect(swept).toBe(2);
      expect((await jobModel.findOne({ publicId: 's1' }).lean())?.status).toBe(CleanupJobStatus.FAILED);
      expect((await jobModel.findOne({ publicId: 's2' }).lean())?.status).toBe(CleanupJobStatus.FAILED);
      // A job with a live lease is left alone (its worker may still finish).
      expect((await jobModel.findOne({ publicId: 's3' }).lean())?.status).toBe(CleanupJobStatus.PROCESSING);
    });

    it('fencing: an old claimToken cannot complete, release, renew or fail the job', async () => {
      await seed('f1');
      const claimed = requireValue(
        await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
        'claimed',
      );

      expect(await jobs.complete(claimed._id, 'stale')).toBe(false);
      expect(await jobs.release(claimed._id, 'stale', new Date(), 'e')).toBe(false);
      expect(await jobs.renewLease(claimed._id, 'stale', new Date())).toBe(false);
      expect(await jobs.markFailed(claimed._id, 'stale', 'e', new Date())).toBe(false);

      expect(await jobs.renewLease(claimed._id, requireValue(claimed.claimToken, 'token'), new Date(Date.now() + 1000))).toBe(true);
      expect(await jobs.complete(claimed._id, requireValue(claimed.claimToken, 'token'))).toBe(true);
      expect(await jobModel.countDocuments({ publicId: 'f1' })).toBe(0);
    });

    it('a second worker taking over makes the first worker fenced out', async () => {
      await seed('f2', {
        status: CleanupJobStatus.PROCESSING,
        attempts: 1,
        leaseUntil: new Date(Date.now() - 1000),
        claimToken: 'worker-A',
      });

      const takenOver = requireValue(
        await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
        'claimed',
      );

      expect(takenOver.claimToken).not.toBe('worker-A');
      expect(await jobs.complete(takenOver._id, 'worker-A')).toBe(false);
      expect(await jobModel.countDocuments({ publicId: 'f2' })).toBe(1);
    });

    it('release returns the job to PENDING with a later nextAttemptAt', async () => {
      await seed('r1');
      const claimed = requireValue(
        await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS),
        'claimed',
      );
      const later = new Date(Date.now() + 120_000);

      await jobs.release(claimed._id, requireValue(claimed.claimToken, 'token'), later, 'boom');

      const stored = requireValue(await jobModel.findOne({ publicId: 'r1' }).lean(), 'job');
      expect(stored.status).toBe(CleanupJobStatus.PENDING);
      expect(stored.lastError).toBe('boom');
      expect(stored.nextAttemptAt.getTime()).toBe(later.getTime());
      expect(await jobs.claimNext(new Date(), CLEANUP_MAX_ATTEMPTS, CLEANUP_LEASE_MS)).toBeNull();
    });

    it('manual retry resets only FAILED jobs', async () => {
      const failed = await seed('m1', {
        status: CleanupJobStatus.FAILED,
        attempts: CLEANUP_MAX_ATTEMPTS,
        failedAt: new Date(),
        lastError: 'x',
      });
      const pending = await seed('m2');

      const reset = requireValue(await jobs.resetForRetry(failed._id), 'reset');
      expect(reset.status).toBe(CleanupJobStatus.PENDING);
      expect(reset.attempts).toBe(0);
      expect(reset.failedAt).toBeUndefined();
      expect(await jobs.resetForRetry(pending._id)).toBeNull();
    });

    it('lists FAILED jobs newest first with pagination', async () => {
      for (let i = 0; i < 3; i += 1) {
        await seed(`l${i}`, {
          status: CleanupJobStatus.FAILED,
          failedAt: new Date(Date.now() + i * 1000),
        });
      }

      const page = await jobs.findPageByStatus(CleanupJobStatus.FAILED, { page: 1, limit: 2 });
      expect(page.total).toBe(3);
      expect(page.items.map((j) => j.publicId)).toEqual(['l2', 'l1']);
    });

    it('end to end: worker deletes the image and removes the job', async () => {
      await seed('w1');
      cloudinary.deleteImage.mockResolvedValue(undefined);
      const worker = new PortfolioCleanupService(jobs, cloudinary as never);

      await worker.runCycle();

      expect(cloudinary.deleteImage).toHaveBeenCalledWith('w1');
      expect(await jobModel.countDocuments({ publicId: 'w1' })).toBe(0);
    });

    it('end to end: a failing deletion releases the job with backoff', async () => {
      await seed('w2');
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));
      const worker = new PortfolioCleanupService(jobs, cloudinary as never);

      await worker.runCycle();

      const stored = requireValue(await jobModel.findOne({ publicId: 'w2' }).lean(), 'job');
      expect(stored.status).toBe(CleanupJobStatus.PENDING);
      expect(stored.attempts).toBe(1);
      expect(stored.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('end to end: the last failing attempt ends in FAILED and stays for review', async () => {
      await seed('w3', { attempts: CLEANUP_MAX_ATTEMPTS - 1 });
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));
      const worker = new PortfolioCleanupService(jobs, cloudinary as never);

      await worker.runCycle();

      const stored = requireValue(await jobModel.findOne({ publicId: 'w3' }).lean(), 'job');
      expect(stored.status).toBe(CleanupJobStatus.FAILED);
      expect(stored.attempts).toBe(CLEANUP_MAX_ATTEMPTS);
      expect(stored.failedAt).toBeInstanceOf(Date);
    });
  });
});