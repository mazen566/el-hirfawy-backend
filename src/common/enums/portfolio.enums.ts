export enum PortfolioStatus {
  PENDING = 'Pending',
  APPROVED = 'Approved',
  REJECTED = 'Rejected',
}

export enum CleanupJobStatus {
  PENDING = 'Pending',
  PROCESSING = 'Processing',
  FAILED = 'Failed',
}

export enum CleanupJobReason {
  UPLOAD_PENDING = 'upload_pending',
  UPLOAD_ROLLBACK = 'upload_rollback',
  PHOTO_DELETED = 'photo_deleted',
  PROJECT_DELETED = 'project_deleted',
  PORTFOLIO_DELETED = 'portfolio_deleted',
}