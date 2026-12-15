import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,

  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';
import {
  CleanupJobReason,
  CleanupJobStatus,
  CloudinaryService,
  UserRole,
  validateImage,
  VerificationStatus,
} from '../../common/index.js';
import {
  MAX_PHOTOS_PER_PORTFOLIO_DELETION,
  MAX_PHOTOS_PER_PROJECT,
  normalizePage,
  PageOptions,
  PortfolioCleanupJobRepository,
  PortfolioPhoto,
  PortfolioProjectRepository,
  ProviderPortfolioRepository,
  ProviderRepository,
  UPLOAD_PENDING_DELAY_MS,
} from '../../models/index.js';
import { ApprovePortfolioDto } from './dto/approve-portfolio.dto.js';
import { CleanupJobsQueryDto } from './dto/cleanup-job-query.dto.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { PortfolioQueryDto } from './dto/portfolio-query.dto.js';
import { RejectPortfolioDto } from './dto/reject-portfolio.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import {
  toAdminPortfolio,
  toAdminPortfolioRow,
  toCleanupJob,
  toPrivateProject,
  toProviderPortfolio,
  toPublicPortfolio,
  toPublicProject,
} from './portfolio.mapper.js';

const UPLOAD_FOLDER_ROOT = 'el-hirfawy/provider-portfolios';

// Above this number of photos the immediate Cloudinary deletion is skipped
// and the durable cleanup worker handles everything (keeps requests fast).
const IMMEDIATE_DELETE_LIMIT = 20;

@Injectable()
export class ProviderPortfolioService {
  private readonly logger = new Logger(ProviderPortfolioService.name);

  constructor(
    private readonly portfolioRepository: ProviderPortfolioRepository,
    private readonly projectRepository: PortfolioProjectRepository,
    private readonly cleanupRepository: PortfolioCleanupJobRepository,
    private readonly providerRepository: ProviderRepository,
    private readonly cloudinaryService: CloudinaryService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // ---------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------

  private assertObjectId(id: string, field: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${field}`);
    }
  }

  // One transaction. The callback may be retried by withTransaction on
  // transient errors, so it only performs MongoDB work (idempotent).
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

  // The status always comes from the database, never from the JWT or body.
  private async assertProviderApproved(providerId: string): Promise<void> {
    const provider = await this.providerRepository.getOne(
      { _id: providerId, role: UserRole.PROVIDER },
      { verificationStatus: 1 },
    );

    if (!provider) throw new NotFoundException('Provider not found');

    if (provider.verificationStatus === VerificationStatus.PENDING) {
      throw new ForbiddenException(
        'Your account is pending verification. You cannot modify your portfolio yet.',
      );
    }

    if (provider.verificationStatus === VerificationStatus.REJECTED) {
      throw new ForbiddenException(
        'Your account verification was rejected. You cannot modify your portfolio.',
      );
    }
  }

  private async markChanged(
    portfolioId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const ok = await this.portfolioRepository.markContentChanged(
      portfolioId,
      session,
    );
    // Throwing aborts the transaction.
    if (!ok) throw new NotFoundException('Portfolio not found');
  }

  private async validateFiles(
    files: Express.Multer.File[] | undefined,
    { min }: { min: number },
  ): Promise<Express.Multer.File[]> {
    const list = files ?? [];

    if (list.length > MAX_PHOTOS_PER_PROJECT) {
      throw new BadRequestException(
        `A maximum of ${MAX_PHOTOS_PER_PROJECT} photos can be uploaded at once`,
      );
    }

    if (list.length < min) {
      throw new BadRequestException('At least one photo is required');
    }

    // Validate everything before uploading anything.
    await Promise.all(list.map((file) => validateImage(file)));

    return list;
  }

  // ---------------------------------------------------------------------
  // Cloudinary safety net
  // ---------------------------------------------------------------------

  // Deletes images one by one. Returns the ids that were really deleted.
  // CloudinaryService treats "not found" as success.
  private async deleteDirect(publicIds: string[]): Promise<string[]> {
    const deleted: string[] = [];

    for (const publicId of publicIds) {
      try {
        await this.cloudinaryService.deleteImage(publicId);
        deleted.push(publicId);
      } catch (error) {
        this.logger.warn(
          `Direct Cloudinary deletion failed for "${publicId}": ${String(error)}`,
        );
      }
    }

    return deleted;
  }

  // Immediate best-effort deletion after a committed change. The durable
  // job already exists, so any failure here is recovered by the worker.
  private async bestEffortDelete(publicIds: string[]): Promise<void> {
    if (publicIds.length === 0 || publicIds.length > IMMEDIATE_DELETE_LIMIT) {
      return;
    }

    const deleted = await this.deleteDirect(publicIds);

    try {
      await this.cleanupRepository.removeByPublicIds(deleted);
    } catch (error) {
      // Harmless: the worker will find the image already absent.
      this.logger.warn(
        `Could not remove cleanup jobs after deletion: ${String(error)}`,
      );
    }
  }

  // Uploads the files and immediately registers a delayed `upload_pending`
  // job for every uploaded image (before any transaction starts).
  // NOTE: CloudinaryService generates the public_id internally, so it cannot
  // be registered before the upload. The only unprotected window is a
  // process crash between the upload and the registration below.
  private async uploadWithSafetyNet(
    providerId: string,
    files: Express.Multer.File[],
  ): Promise<PortfolioPhoto[]> {
    if (files.length === 0) return [];

    const folder = `${UPLOAD_FOLDER_ROOT}/${providerId}`;

    const settled = await Promise.allSettled(
      files.map((file) => this.cloudinaryService.uploadImage(file, folder)),
    );

    const uploaded: PortfolioPhoto[] = [];
    let anyFailed = false;

    for (const result of settled) {
      if (result.status === 'fulfilled') {
        uploaded.push({
          public_id: result.value.public_id,
          secure_url: result.value.secure_url,
        });
      } else {
        anyFailed = true;
      }
    }

    const ids = uploaded.map((photo) => photo.public_id);

    if (ids.length > 0) {
      try {
        await this.cleanupRepository.enqueue(
          ids,
          CleanupJobReason.UPLOAD_PENDING,
          undefined,
          { delayMs: UPLOAD_PENDING_DELAY_MS },
        );
      } catch (error) {
        // Registration failed: remove the images right now. If even that
        // fails, log the ids so they can be removed manually.
        this.logger.error(
          `Failed to register upload cleanup jobs: ${String(error)}`,
        );
        const deleted = await this.deleteDirect(ids);
        const orphaned = ids.filter((id) => !deleted.includes(id));
        if (orphaned.length > 0) {
          this.logger.error(
            `ORPHANED_CLOUDINARY_IMAGES (manual cleanup required): ${orphaned.join(', ')}`,
          );
        }
        throw new InternalServerErrorException('Failed to upload image');
      }
    }

    if (anyFailed) {
      await this.discardUploaded(ids);
      throw new InternalServerErrorException('Failed to upload image');
    }

    return uploaded;
  }

  // Rolls back uploaded images after a failed transaction or upload.
  // If a deletion fails, its `upload_pending` job stays for the worker.
  private async discardUploaded(publicIds: string[]): Promise<void> {
    if (publicIds.length === 0) return;

    const deleted = await this.deleteDirect(publicIds);

    try {
      await this.cleanupRepository.removeByPublicIds(deleted);
    } catch (error) {
      this.logger.warn(
        `Could not remove upload cleanup jobs: ${String(error)}`,
      );
    }
  }

  // ---------------------------------------------------------------------
  // Provider: content changes
  // ---------------------------------------------------------------------

  async createProject(
    providerId: string,
    dto: CreateProjectDto,
    files: Express.Multer.File[] | undefined,
  ) {
    this.assertObjectId(providerId, 'Provider ID');
    await this.assertProviderApproved(providerId);

    const validFiles = await this.validateFiles(files, { min: 0 });
    const photos = await this.uploadWithSafetyNet(providerId, validFiles);
    const publicIds = photos.map((photo) => photo.public_id);

    try {
      const project = await this.runInTransaction(async (session) => {
        const portfolio = await this.portfolioRepository.ensureForProvider(
          providerId,
          session,
        );

        const created = await this.projectRepository.createProject(
          {
            portfolio: portfolio._id,
            provider: new Types.ObjectId(providerId),
            title: dto.title,
            description: dto.description,
            photos,
          },
          session,
        );

        await this.markChanged(portfolio._id, session);
        await this.cleanupRepository.removeUploadPending(publicIds, session);

        return created.toObject();
      });

      return toPrivateProject(project);
    } catch (error) {
      await this.discardUploaded(publicIds);
      throw error;
    }
  }

  async updateProject(
    providerId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ) {
    this.assertObjectId(providerId, 'Provider ID');
    this.assertObjectId(projectId, 'Project ID');
    await this.assertProviderApproved(providerId);

    const changes: { title?: string; description?: string } = {};
    if (dto.title !== undefined) changes.title = dto.title;
    if (dto.description !== undefined) changes.description = dto.description;

    const project = await this.runInTransaction(async (session) => {
      const updated = await this.projectRepository.updateOwned(
        projectId,
        providerId,
        changes,
        session,
      );

      if (!updated) throw new NotFoundException('Project not found');

      await this.markChanged(updated.portfolio, session);

      return updated;
    });

    return toPrivateProject(project);
  }

  async addPhotos(
    providerId: string,
    projectId: string,
    files: Express.Multer.File[] | undefined,
  ) {
    this.assertObjectId(providerId, 'Provider ID');
    this.assertObjectId(projectId, 'Project ID');
    await this.assertProviderApproved(providerId);

    const validFiles = await this.validateFiles(files, { min: 1 });

    // Cheap pre-check so we do not upload when the cap is already reached.
    // The atomic condition in the repository is the real guarantee.
    const existing = await this.projectRepository.findOwned(
      projectId,
      providerId,
    );
    if (!existing) throw new NotFoundException('Project not found');

    if (existing.photos.length + validFiles.length > MAX_PHOTOS_PER_PROJECT) {
      throw new ConflictException(
        `A project can have at most ${MAX_PHOTOS_PER_PROJECT} photos`,
      );
    }

    const photos = await this.uploadWithSafetyNet(providerId, validFiles);
    const publicIds = photos.map((photo) => photo.public_id);

    try {
      const project = await this.runInTransaction(async (session) => {
        const updated = await this.projectRepository.addPhotos(
          projectId,
          providerId,
          photos,
          session,
        );

        if (!updated) {
          const current = await this.projectRepository.findOwned(
            projectId,
            providerId,
            session,
          );

          if (!current) throw new NotFoundException('Project not found');

          throw new ConflictException(
            `A project can have at most ${MAX_PHOTOS_PER_PROJECT} photos`,
          );
        }

        await this.markChanged(updated.portfolio, session);
        await this.cleanupRepository.removeUploadPending(publicIds, session);

        return updated;
      });

      return toPrivateProject(project);
    } catch (error) {
      await this.discardUploaded(publicIds);
      throw error;
    }
  }

  async removePhoto(providerId: string, projectId: string, publicId: string) {
    this.assertObjectId(providerId, 'Provider ID');
    this.assertObjectId(projectId, 'Project ID');
    await this.assertProviderApproved(providerId);

    const project = await this.runInTransaction(async (session) => {
      // The filter proves the photo belongs to THIS project and provider.
      const updated = await this.projectRepository.removePhoto(
        projectId,
        providerId,
        publicId,
        session,
      );

      if (!updated) throw new NotFoundException('Photo not found');

      await this.markChanged(updated.portfolio, session);

      // Durable cleanup job in the same transaction as the removal.
      await this.cleanupRepository.enqueue(
        [publicId],
        CleanupJobReason.PHOTO_DELETED,
        session,
      );

      return updated;
    });

    await this.bestEffortDelete([publicId]);

    return toPrivateProject(project);
  }

  async deleteProject(providerId: string, projectId: string) {
    this.assertObjectId(providerId, 'Provider ID');
    this.assertObjectId(projectId, 'Project ID');
    await this.assertProviderApproved(providerId);

    const publicIds = await this.runInTransaction(async (session) => {
      const deleted = await this.projectRepository.deleteOwned(
        projectId,
        providerId,
        session,
      );

      if (!deleted) throw new NotFoundException('Project not found');

      await this.markChanged(deleted.portfolio, session);

      const ids = deleted.photos.map((photo) => photo.public_id);

      await this.cleanupRepository.enqueue(
        ids,
        CleanupJobReason.PROJECT_DELETED,
        session,
      );

      return ids;
    });

    await this.bestEffortDelete(publicIds);
  }

  // ---------------------------------------------------------------------
  // Portfolio deletion (Provider's own, or Admin)
  // ---------------------------------------------------------------------

  async deleteMyPortfolio(providerId: string) {
    this.assertObjectId(providerId, 'Provider ID');

    const portfolio = await this.portfolioRepository.findByProvider(providerId);
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    await this.deletePortfolioById(portfolio._id);
  }

  async deletePortfolioAsAdmin(portfolioId: string) {
    this.assertObjectId(portfolioId, 'Portfolio ID');
    await this.deletePortfolioById(new Types.ObjectId(portfolioId));
  }

  // One transaction: Portfolio, projects and cleanup jobs together. Never
  // split into partial commits.
  private async deletePortfolioById(portfolioId: Types.ObjectId) {
    const publicIds = await this.runInTransaction(async (session) => {
      // Deleting the Portfolio document first serializes this operation
      // against concurrent content changes (they all write that document).
      const deleted = await this.portfolioRepository.deleteById(
        portfolioId,
        session,
      );

      if (!deleted) throw new NotFoundException('Portfolio not found');

      const { publicIds: ids, exceeded } =
        await this.projectRepository.collectPublicIds(
          portfolioId,
          MAX_PHOTOS_PER_PORTFOLIO_DELETION,
          session,
        );

      if (exceeded) {
        throw new ConflictException(
          `This portfolio has more than ${MAX_PHOTOS_PER_PORTFOLIO_DELETION} photos. Please delete some projects first, then try again.`,
        );
      }

      await this.cleanupRepository.enqueue(
        ids,
        CleanupJobReason.PORTFOLIO_DELETED,
        session,
      );

      await this.projectRepository.deleteByPortfolio(portfolioId, session);

      return ids;
    });

    await this.bestEffortDelete(publicIds);
  }

  // ---------------------------------------------------------------------
  // Provider: reads
  // ---------------------------------------------------------------------

  async getMyPortfolio(providerId: string) {
    this.assertObjectId(providerId, 'Provider ID');

    const portfolio = await this.portfolioRepository.findByProvider(providerId);
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const [projectsCount, projectsWithoutPhotosCount] = await Promise.all([
      this.projectRepository.countByPortfolio(portfolio._id),
      this.projectRepository.countWithoutPhotos(portfolio._id),
    ]);

    return toProviderPortfolio(portfolio, {
      projectsCount,
      projectsWithoutPhotosCount,
    });
  }

  async getMyProjects(providerId: string, query: PageOptions) {
    this.assertObjectId(providerId, 'Provider ID');

    const portfolio = await this.portfolioRepository.findByProvider(providerId);

    if (!portfolio) {
      const { page, limit } = normalizePage(query);
      return { items: [], total: 0, page, limit };
    }

    const result = await this.projectRepository.findPage(portfolio._id, query);

    return { ...result, items: result.items.map(toPrivateProject) };
  }

  // ---------------------------------------------------------------------
  // Customer (visible Portfolios only; hidden -> 404)
  // ---------------------------------------------------------------------

  async listVisiblePortfolios(query: PageOptions) {
    const result = await this.portfolioRepository.findVisiblePage(query);

    const counts = await this.projectRepository.countByPortfolioIds(
      result.items.map((item) => item._id),
    );

    return {
      ...result,
      items: result.items.map((item) =>
        toPublicPortfolio(item, counts.get(item._id.toString()) ?? 0),
      ),
    };
  }

  private async requireVisibleById(portfolioId: string) {
    this.assertObjectId(portfolioId, 'Portfolio ID');

    const visible = await this.portfolioRepository.findVisibleById(portfolioId);
    if (!visible) throw new NotFoundException('Portfolio not found');

    return visible;
  }

  private async requireVisibleByProvider(providerId: string) {
    this.assertObjectId(providerId, 'Provider ID');

    const visible =
      await this.portfolioRepository.findVisibleByProvider(providerId);
    if (!visible) throw new NotFoundException('Portfolio not found');

    return visible;
  }

  async getVisiblePortfolioById(portfolioId: string) {
    const visible = await this.requireVisibleById(portfolioId);
    const count = await this.projectRepository.countByPortfolio(visible._id);
    return toPublicPortfolio(visible, count);
  }

  async getVisiblePortfolioByProvider(providerId: string) {
    const visible = await this.requireVisibleByProvider(providerId);
    const count = await this.projectRepository.countByPortfolio(visible._id);
    return toPublicPortfolio(visible, count);
  }

  // Visibility is verified BEFORE any project is read.
  async getVisibleProjectsById(portfolioId: string, query: PageOptions) {
    const visible = await this.requireVisibleById(portfolioId);
    const result = await this.projectRepository.findPage(visible._id, query);
    return { ...result, items: result.items.map(toPublicProject) };
  }

  async getVisibleProjectsByProvider(providerId: string, query: PageOptions) {
    const visible = await this.requireVisibleByProvider(providerId);
    const result = await this.projectRepository.findPage(visible._id, query);
    return { ...result, items: result.items.map(toPublicProject) };
  }

  // ---------------------------------------------------------------------
  // Admin
  // ---------------------------------------------------------------------

  async listPortfoliosAsAdmin(query: PortfolioQueryDto) {
    const result = await this.portfolioRepository.findAdminPage(query);

    const counts = await this.projectRepository.countByPortfolioIds(
      result.items.map((item) => item._id),
    );

    return {
      ...result,
      items: result.items.map((item) =>
        toAdminPortfolioRow(item, counts.get(item._id.toString()) ?? 0),
      ),
    };
  }

  async getPortfolioAsAdmin(portfolioId: string) {
    this.assertObjectId(portfolioId, 'Portfolio ID');

    const portfolio = await this.portfolioRepository.findById(portfolioId);
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const [projectsCount, projectsWithoutPhotosCount] = await Promise.all([
      this.projectRepository.countByPortfolio(portfolio._id),
      this.projectRepository.countWithoutPhotos(portfolio._id),
    ]);

    return toAdminPortfolio(portfolio, {
      projectsCount,
      projectsWithoutPhotosCount,
    });
  }

  async getProjectsAsAdmin(portfolioId: string, query: PageOptions) {
    this.assertObjectId(portfolioId, 'Portfolio ID');

    const portfolio = await this.portfolioRepository.findById(portfolioId);
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const result = await this.projectRepository.findPage(portfolio._id, query);

    return { ...result, items: result.items.map(toPrivateProject) };
  }

  // Everything is validated INSIDE the transaction, and the final update is
  // conditional on status and contentVersion. A concurrent content change
  // writes the same Portfolio document, so the two cannot both win.
  async approvePortfolio(
    portfolioId: string,
    dto: ApprovePortfolioDto,
    adminId: string,
  ) {
    this.assertObjectId(portfolioId, 'Portfolio ID');
    this.assertObjectId(adminId, 'Admin ID');

    const approved = await this.runInTransaction(async (session) => {
      const portfolio = await this.portfolioRepository.findById(
        portfolioId,
        session,
      );

      if (!portfolio) throw new NotFoundException('Portfolio not found');

      if (portfolio.status !== 'Pending') {
        throw new ConflictException('Only pending portfolios can be approved');
      }

      if (portfolio.contentVersion !== dto.expectedVersion) {
        throw new ConflictException(
          'The portfolio content changed while you were reviewing it. Please reload and review again.',
        );
      }

      const total = await this.projectRepository.countByPortfolio(
        portfolio._id,
        session,
      );

      if (total === 0) {
        throw new BadRequestException(
          'A portfolio without projects cannot be approved',
        );
      }

      const withoutPhotos = await this.projectRepository.countWithoutPhotos(
        portfolio._id,
        session,
      );

      if (withoutPhotos > 0) {
        throw new BadRequestException(
          'A project without photos prevents approval. The provider must add a photo to it or delete it, then the portfolio can be reviewed again.',
        );
      }

      const updated = await this.portfolioRepository.markApproved(
        portfolio._id,
        dto.expectedVersion,
        adminId,
        session,
      );

      if (!updated) {
        throw new ConflictException(
          'The portfolio changed while you were reviewing it. Please reload and review again.',
        );
      }

      return updated;
    });

    return {
      id: approved._id,
      status: approved.status,
      contentVersion: approved.contentVersion,
      reviewedAt: approved.reviewedAt ?? null,
    };
  }

  async rejectPortfolio(
    portfolioId: string,
    dto: RejectPortfolioDto,
    adminId: string,
  ) {
    this.assertObjectId(portfolioId, 'Portfolio ID');
    this.assertObjectId(adminId, 'Admin ID');

    const rejected = await this.runInTransaction(async (session) => {
      const portfolio = await this.portfolioRepository.findById(
        portfolioId,
        session,
      );

      if (!portfolio) throw new NotFoundException('Portfolio not found');

      if (portfolio.status !== 'Pending') {
        throw new ConflictException('Only pending portfolios can be rejected');
      }

      if (portfolio.contentVersion !== dto.expectedVersion) {
        throw new ConflictException(
          'The portfolio content changed while you were reviewing it. Please reload and review again.',
        );
      }

      const updated = await this.portfolioRepository.markRejected(
        portfolio._id,
        dto.expectedVersion,
        dto.reason,
        adminId,
        session,
      );

      if (!updated) {
        throw new ConflictException(
          'The portfolio changed while you were reviewing it. Please reload and review again.',
        );
      }

      return updated;
    });

    return {
      id: rejected._id,
      status: rejected.status,
      rejectionReason: rejected.rejectionReason ?? null,
      contentVersion: rejected.contentVersion,
      reviewedAt: rejected.reviewedAt ?? null,
    };
  }

  // ---------------------------------------------------------------------
  // Admin: cleanup jobs
  // ---------------------------------------------------------------------

  async listCleanupJobs(query: CleanupJobsQueryDto) {
    const status = query.status ?? CleanupJobStatus.FAILED;
    const result = await this.cleanupRepository.findPageByStatus(status, query);

    return { ...result, items: result.items.map(toCleanupJob) };
  }

  async retryCleanupJob(jobId: string) {
    this.assertObjectId(jobId, 'Cleanup job ID');

    const job = await this.cleanupRepository.resetForRetry(jobId);
    if (!job) throw new NotFoundException('Failed cleanup job not found');

    return toCleanupJob(job);
  }
}