import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerificationStatus } from '../../common/index.js';
import { ProviderPortfolioService } from './provider-portfolio.service.js';

vi.mock('../../common/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../common/index.js')>();
  return { ...actual, validateImage: vi.fn().mockResolvedValue(undefined) };
});

describe('ProviderPortfolioService', () => {
  const PROVIDER_ID = new Types.ObjectId().toString();
  const PROJECT_ID = new Types.ObjectId().toString();
  const PORTFOLIO_ID = new Types.ObjectId();

  const portfolioRepo = {
    ensureForProvider: vi.fn(),
    markContentChanged: vi.fn(),
  };
  const projectRepo = {
    createProject: vi.fn(),
    findOwned: vi.fn(),
    addPhotos: vi.fn(),
    removePhoto: vi.fn(),
    updateOwned: vi.fn(),
    deleteOwned: vi.fn(),
  };
  const cleanupRepo = {
    enqueue: vi.fn(),
    removeUploadPending: vi.fn(),
    removeByPublicIds: vi.fn(),
  };
  const providerRepo = { getOne: vi.fn() };
  const cloudinary = { uploadImage: vi.fn(), deleteImage: vi.fn() };

  const session = {
    withTransaction: vi.fn(async (fn: () => Promise<void>) => {
      await fn();
    }),
    endSession: vi.fn(),
  };
  const connection = { startSession: vi.fn(async () => session) };

  let service: ProviderPortfolioService;

  const file = (name = 'a.png') =>
    ({ originalname: name, buffer: Buffer.from('x') }) as Express.Multer.File;

  const approvedProvider = () =>
    providerRepo.getOne.mockResolvedValue({
      verificationStatus: VerificationStatus.APPROVED,
    });

  beforeEach(() => {
    vi.clearAllMocks();

    session.withTransaction.mockImplementation(async (fn: () => Promise<void>) => {
      await fn();
    });

    portfolioRepo.ensureForProvider.mockResolvedValue({ _id: PORTFOLIO_ID });
    portfolioRepo.markContentChanged.mockResolvedValue(true);
    cleanupRepo.enqueue.mockResolvedValue(undefined);
    cleanupRepo.removeUploadPending.mockResolvedValue(undefined);
    cleanupRepo.removeByPublicIds.mockResolvedValue(undefined);
    cloudinary.deleteImage.mockResolvedValue(undefined);
    let n = 0;
    cloudinary.uploadImage.mockImplementation(async () => {
      n += 1;
      return { public_id: `img/${n}`, secure_url: `https://x/${n}` };
    });

    service = new ProviderPortfolioService(
      portfolioRepo as never,
      projectRepo as never,
      cleanupRepo as never,
      providerRepo as never,
      cloudinary as never,
      connection as never,
    );
  });

  describe('provider eligibility', () => {
    it.each([
      [VerificationStatus.PENDING, /pending verification/],
      [VerificationStatus.REJECTED, /rejected/],
    ])('%s provider gets 403 with no upload or write', async (status, msg) => {
      providerRepo.getOne.mockResolvedValue({ verificationStatus: status });

      const promise = service.createProject(
        PROVIDER_ID,
        { title: 't', description: 'd' },
        [file()],
      );

      await expect(promise).rejects.toThrow(ForbiddenException);
      await expect(promise).rejects.toThrow(msg);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
      expect(projectRepo.createProject).not.toHaveBeenCalled();
    });

    it('unapproved provider without files gets 403, not 400', async () => {
      providerRepo.getOne.mockResolvedValue({
        verificationStatus: VerificationStatus.PENDING,
      });

      await expect(
        service.createProject(PROVIDER_ID, { title: 't', description: 'd' }, []),
      ).rejects.toThrow(ForbiddenException);
    });

    it.each([
      ['updateProject', () => service.updateProject(PROVIDER_ID, PROJECT_ID, { title: 'x' })],
      ['deleteProject', () => service.deleteProject(PROVIDER_ID, PROJECT_ID)],
      ['removePhoto', () => service.removePhoto(PROVIDER_ID, PROJECT_ID, 'img/1')],
      ['addPhotos', () => service.addPhotos(PROVIDER_ID, PROJECT_ID, [file()])],
    ])('%s is blocked with 403 for a pending provider', async (_name, call) => {
      providerRepo.getOne.mockResolvedValue({
        verificationStatus: VerificationStatus.PENDING,
      });

      await expect(call()).rejects.toThrow(ForbiddenException);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
      expect(connection.startSession).not.toHaveBeenCalled();
    });
  });

  describe('createProject', () => {
    it.each([0, 1, 2])('creates a project with %i photos', async (count) => {
      approvedProvider();
      projectRepo.createProject.mockResolvedValue({
        toObject: () => ({
          _id: new Types.ObjectId(),
          title: 't',
          description: 'd',
          photos: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      });

      await service.createProject(
        PROVIDER_ID,
        { title: 't', description: 'd' },
        Array.from({ length: count }, () => file()),
      );

      expect(cloudinary.uploadImage).toHaveBeenCalledTimes(count);
      expect(portfolioRepo.markContentChanged).toHaveBeenCalledTimes(1);
    });

    it('rejects more than 2 files with 400 before any upload', async () => {
      approvedProvider();

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file(), file(), file()],
        ),
      ).rejects.toThrow(BadRequestException);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
    });

    it('rejects an invalid provider id with 400', async () => {
      await expect(
        service.createProject('nope', { title: 't', description: 'd' }, []),
      ).rejects.toThrow(BadRequestException);
    });

    it('registers upload_pending jobs BEFORE starting the transaction', async () => {
      approvedProvider();
      projectRepo.createProject.mockResolvedValue({
        toObject: () => ({ _id: new Types.ObjectId(), photos: [] }),
      });

      await service.createProject(
        PROVIDER_ID,
        { title: 't', description: 'd' },
        [file()],
      );

      const enqueueOrder = cleanupRepo.enqueue.mock.invocationCallOrder[0];
      const sessionOrder = connection.startSession.mock.invocationCallOrder[0];
      expect(enqueueOrder).toBeLessThan(sessionOrder);
    });

    it('removes upload_pending jobs inside the same transaction', async () => {
      approvedProvider();
      projectRepo.createProject.mockResolvedValue({
        toObject: () => ({ _id: new Types.ObjectId(), photos: [] }),
      });

      await service.createProject(
        PROVIDER_ID,
        { title: 't', description: 'd' },
        [file()],
      );

      expect(cleanupRepo.removeUploadPending).toHaveBeenCalledWith(
        ['img/1'],
        session,
      );
    });

    it('does NOT start the transaction and deletes images when job registration fails', async () => {
      approvedProvider();
      cleanupRepo.enqueue.mockRejectedValue(new Error('db down'));

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file(), file()],
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(connection.startSession).not.toHaveBeenCalled();
      expect(cloudinary.deleteImage).toHaveBeenCalledTimes(2);
    });

    it('still throws without a transaction when registration AND direct deletion fail', async () => {
      approvedProvider();
      cleanupRepo.enqueue.mockRejectedValue(new Error('db down'));
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file()],
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('deletes uploaded images when the transaction fails', async () => {
      approvedProvider();
      projectRepo.createProject.mockRejectedValue(new Error('write failed'));

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file(), file()],
        ),
      ).rejects.toThrow('write failed');

      expect(cloudinary.deleteImage).toHaveBeenCalledTimes(2);
    });

    it('keeps the pending jobs when rollback deletion fails', async () => {
      approvedProvider();
      projectRepo.createProject.mockRejectedValue(new Error('write failed'));
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file()],
        ),
      ).rejects.toThrow('write failed');

      // Nothing was deleted, so no job is removed (the worker will retry).
      expect(cleanupRepo.removeByPublicIds).toHaveBeenCalledWith([]);
    });

    it('cleans up everything when one of two uploads fails', async () => {
      approvedProvider();
      cloudinary.uploadImage
        .mockResolvedValueOnce({ public_id: 'img/a', secure_url: 'u' })
        .mockRejectedValueOnce(new Error('upload failed'));

      await expect(
        service.createProject(
          PROVIDER_ID,
          { title: 't', description: 'd' },
          [file(), file()],
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(cloudinary.deleteImage).toHaveBeenCalledWith('img/a');
      expect(connection.startSession).not.toHaveBeenCalled();
    });
  });

  describe('addPhotos (cap of 2 per project, not per portfolio)', () => {
    it('409 before any upload when the project already has 1 photo and 2 are sent', async () => {
      approvedProvider();
      projectRepo.findOwned.mockResolvedValue({
        photos: [{ public_id: 'a', secure_url: 'u' }],
      });

      await expect(
        service.addPhotos(PROVIDER_ID, PROJECT_ID, [file(), file()]),
      ).rejects.toThrow(ConflictException);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
    });

    it('409 when the project already has 2 photos', async () => {
      approvedProvider();
      projectRepo.findOwned.mockResolvedValue({
        photos: [
          { public_id: 'a', secure_url: 'u' },
          { public_id: 'b', secure_url: 'u' },
        ],
      });

      await expect(
        service.addPhotos(PROVIDER_ID, PROJECT_ID, [file()]),
      ).rejects.toThrow(ConflictException);
    });

    it('404 when the project does not belong to the provider', async () => {
      approvedProvider();
      projectRepo.findOwned.mockResolvedValue(null);

      await expect(
        service.addPhotos(PROVIDER_ID, PROJECT_ID, [file()]),
      ).rejects.toThrow(NotFoundException);
    });

    it('requires at least one file', async () => {
      approvedProvider();

      await expect(
        service.addPhotos(PROVIDER_ID, PROJECT_ID, []),
      ).rejects.toThrow(BadRequestException);
    });

    it('409 and image rollback when the atomic cap check loses a race', async () => {
      approvedProvider();
      projectRepo.findOwned
        .mockResolvedValueOnce({ photos: [] }) // pre-check passes
        .mockResolvedValueOnce({ photos: [{}, {}] }); // inside transaction
      projectRepo.addPhotos.mockResolvedValue(null);

      await expect(
        service.addPhotos(PROVIDER_ID, PROJECT_ID, [file(), file()]),
      ).rejects.toThrow(ConflictException);

      expect(cloudinary.deleteImage).toHaveBeenCalledTimes(2);
    });

    it('succeeds and marks content changed', async () => {
      approvedProvider();
      projectRepo.findOwned.mockResolvedValue({ photos: [] });
      projectRepo.addPhotos.mockResolvedValue({
        _id: new Types.ObjectId(),
        portfolio: PORTFOLIO_ID,
        title: 't',
        description: 'd',
        photos: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await service.addPhotos(PROVIDER_ID, PROJECT_ID, [file()]);

      expect(portfolioRepo.markContentChanged).toHaveBeenCalledWith(
        PORTFOLIO_ID,
        session,
      );
    });
  });

  describe('removePhoto', () => {
    it('404 and no cleanup when the photo is not in this provider project', async () => {
      approvedProvider();
      projectRepo.removePhoto.mockResolvedValue(null);

      await expect(
        service.removePhoto(PROVIDER_ID, PROJECT_ID, 'other/img'),
      ).rejects.toThrow(NotFoundException);

      expect(cleanupRepo.enqueue).not.toHaveBeenCalled();
      expect(cloudinary.deleteImage).not.toHaveBeenCalled();
    });

    it('enqueues the cleanup job inside the transaction and deletes best-effort', async () => {
      approvedProvider();
      projectRepo.removePhoto.mockResolvedValue({
        _id: new Types.ObjectId(),
        portfolio: PORTFOLIO_ID,
        title: 't',
        description: 'd',
        photos: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await service.removePhoto(PROVIDER_ID, PROJECT_ID, 'img/9');

      expect(cleanupRepo.enqueue).toHaveBeenCalledWith(
        ['img/9'],
        'photo_deleted',
        session,
      );
      expect(portfolioRepo.markContentChanged).toHaveBeenCalledWith(
        PORTFOLIO_ID,
        session,
      );
      expect(cloudinary.deleteImage).toHaveBeenCalledWith('img/9');
    });

    it('does not fail the request when direct deletion fails (job remains)', async () => {
      approvedProvider();
      projectRepo.removePhoto.mockResolvedValue({
        _id: new Types.ObjectId(),
        portfolio: PORTFOLIO_ID,
        title: 't',
        description: 'd',
        photos: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      cloudinary.deleteImage.mockRejectedValue(new Error('cloud down'));

      await expect(
        service.removePhoto(PROVIDER_ID, PROJECT_ID, 'img/9'),
      ).resolves.toBeDefined();
    });
  });

  describe('invalid ids', () => {
    it('400 for invalid project id', async () => {
      await expect(
        service.updateProject(PROVIDER_ID, 'bad', { title: 'x' }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});