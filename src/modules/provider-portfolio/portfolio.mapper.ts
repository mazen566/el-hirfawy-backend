import type {
  PortfolioCleanupJob,
  PortfolioProject,
  ProviderPortfolio,
  VisiblePortfolioItem,
} from '../../models/index.js';

type ProjectLike = Pick<
  PortfolioProject,
  '_id' | 'title' | 'description' | 'photos' | 'createdAt' | 'updatedAt'
>;

// Provider / Admin view: includes public_id.
export function toPrivateProject(project: ProjectLike) {
  return {
    id: project._id,
    title: project.title,
    description: project.description,
    photos: project.photos.map((photo) => ({
      public_id: photo.public_id,
      secure_url: photo.secure_url,
    })),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

// Customer view: public_id is never exposed.
export function toPublicProject(project: ProjectLike) {
  return {
    id: project._id,
    title: project.title,
    description: project.description,
    photos: project.photos.map((photo) => ({
      secure_url: photo.secure_url,
    })),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export interface PortfolioCounts {
  projectsCount: number;
  projectsWithoutPhotosCount: number;
}

// Provider's own Portfolio (no projects array).
export function toProviderPortfolio(
  portfolio: ProviderPortfolio,
  counts: PortfolioCounts,
) {
  return {
    id: portfolio._id,
    status: portfolio.status,
    rejectionReason: portfolio.rejectionReason ?? null,
    reviewedAt: portfolio.reviewedAt ?? null,
    projectsCount: counts.projectsCount,
    projectsWithoutPhotosCount: counts.projectsWithoutPhotosCount,
    createdAt: portfolio.createdAt,
    updatedAt: portfolio.updatedAt,
  };
}

// Admin details: adds provider id and contentVersion (for expectedVersion).
export function toAdminPortfolio(
  portfolio: ProviderPortfolio,
  counts: PortfolioCounts,
) {
  return {
    ...toProviderPortfolio(portfolio, counts),
    provider: portfolio.provider,
    contentVersion: portfolio.contentVersion,
    reviewedBy: portfolio.reviewedBy ?? null,
  };
}

// Admin list row (no per-portfolio empty-photo count).
export function toAdminPortfolioRow(
  portfolio: ProviderPortfolio,
  projectsCount: number,
) {
  return {
    id: portfolio._id,
    provider: portfolio.provider,
    status: portfolio.status,
    contentVersion: portfolio.contentVersion,
    projectsCount,
    createdAt: portfolio.createdAt,
    updatedAt: portfolio.updatedAt,
  };
}

// Customer view of a visible Portfolio.
export function toPublicPortfolio(
  item: VisiblePortfolioItem,
  projectsCount: number,
) {
  return {
    id: item._id,
    provider: {
      id: item.provider._id,
      firstName: item.provider.firstName,
      lastName: item.provider.lastName,
      service: item.provider.service ?? null,
    },
    projectsCount,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export function toCleanupJob(job: PortfolioCleanupJob) {
  return {
    id: job._id,
    publicId: job.publicId,
    status: job.status,
    reason: job.reason,
    attempts: job.attempts,
    nextAttemptAt: job.nextAttemptAt,
    lastError: job.lastError,
    failedAt: job.failedAt,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}