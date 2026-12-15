import { IsEnum, IsOptional } from 'class-validator';
import { PortfolioStatus } from '../../../common/index.js';
import { PaginationQueryDto } from './pagination-query.dto.js';

// Admin list filter (query string only, never a request body).
export class PortfolioQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(PortfolioStatus)
  status?: PortfolioStatus;
}