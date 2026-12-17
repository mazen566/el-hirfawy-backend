import { IsEnum, IsOptional } from 'class-validator';
import { CleanupJobStatus } from '../../../common/index.js';
import { PaginationQueryDto } from './pagination-query.dto.js';

export class CleanupJobsQueryDto extends PaginationQueryDto {
  // Defaults to FAILED in the controller when omitted.
  @IsOptional()
  @IsEnum(CleanupJobStatus)
  status?: CleanupJobStatus;
}