import { Transform, Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { REJECTION_REASON_MAX_LENGTH } from '../../../models/provider-portfolio/portfolio.shared.js';

export class RejectPortfolioDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(REJECTION_REASON_MAX_LENGTH)
  reason: string;

  // The contentVersion the admin reviewed (from GET /admin/:id).
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion: number;
}