import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

class EditProviderAddressDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  district?: string;
}

export class EditProfileDto {
  // Common user fields
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phone?: string;

  // Provider-only fields
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  bio?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  experience?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => EditProviderAddressDto)
  address?: EditProviderAddressDto;
}
