import {
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsString,
  Matches,
  Min,
} from 'class-validator';

export class CreateOfferDto {
  @IsMongoId()
  serviceRequest: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  proposedPrice: number;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'appointmentDate must be in YYYY-MM-DD format',
  })
  appointmentDate: string;

  @IsString()
  @Matches(/^\d{2}:\d{2}$/, {
    message: 'appointmentTime must be in HH:mm format',
  })
  appointmentTime: string;

  @IsString()
  @IsNotEmpty({ message: 'description is required' })
  description: string;
}
