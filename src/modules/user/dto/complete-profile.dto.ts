import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { Type } from 'class-transformer';

class AddressDto {
  @IsString()
  @IsNotEmpty()
  district: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  street?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  apartment?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  floor?: string;
}

export class CompleteProfileDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  service?: string;

  @IsOptional()
  @IsNumber()
  @IsNotEmpty()
  experience?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  bio?: string;

  @ValidateNested()
  @Type(() => AddressDto)
  address: AddressDto;
}
