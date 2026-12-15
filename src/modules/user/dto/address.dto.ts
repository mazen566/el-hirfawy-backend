import {
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class AddressDto {
  @IsString()
  @IsNotEmpty()
  district: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  street?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  apartment?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  floor?: string;
}