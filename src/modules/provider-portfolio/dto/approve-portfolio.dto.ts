import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class ApprovePortfolioDto {
  // The contentVersion the admin reviewed (from GET /admin/:id).
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion: number;
}