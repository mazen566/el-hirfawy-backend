import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

class LocationDto {
  @IsString()
  @IsNotEmpty()
  readonly type: string;

  @IsArray()
  @IsNumber({}, { each: true })
  readonly coordinates: number[];
}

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

class PreferredDateDto {
  @IsDateString({ strict: true })
  startDate: string;

  @IsDateString({ strict: true })
  endDate: string;
}

class PreferredTimeDto {
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'startTime must be in HH:mm format',
  })
  startTime: string;

  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'endTime must be in HH:mm format',
  })
  endTime: string;
}

export class CreateServiceRequestDto {
  @IsMongoId()
  category: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @IsString()
  @IsNotEmpty()
  description: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  aiEstimatedMin: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  aiEstimatedMax: number;

  // @IsNumber({ maxDecimalPlaces: 2 })
  // @Min(0.01)
  // customerOffer: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  @IsObject()
  location?: LocationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  @IsObject()
  address?: AddressDto;

  @ValidateNested()
  @Type(() => PreferredDateDto)
  @IsObject()
  preferredDate: PreferredDateDto;

  @ValidateNested()
  @Type(() => PreferredTimeDto)
  @IsObject()
  preferredTime: PreferredTimeDto;
}
