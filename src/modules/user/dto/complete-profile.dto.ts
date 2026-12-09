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

// export class WorkingHoursDto {
//   @IsString()
//   @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
//   from: string;

//   @IsString()
//   @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
//   to: string;
// }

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

  // @ValidateNested()
  // @Type(() => WorkingHoursDto)
  // @IsOptional()
  // workingHours?: WorkingHoursDto;

  @ValidateNested()
  @Type(() => AddressDto)
  address: AddressDto;
}
