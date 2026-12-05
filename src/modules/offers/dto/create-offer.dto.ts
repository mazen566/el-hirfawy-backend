import { IsInt, IsMongoId, Min } from 'class-validator';

export class CreateOfferDto {
  @IsMongoId()
  serviceRequest: string;

  @IsInt()
  @Min(1)
  proposedPricePiastres: number;
}
