import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AbstractRepository } from '../abstract.repository.js';
import { Provider } from './provider.schema.js';

@Injectable()
export class ProviderRepository extends AbstractRepository<Provider> {
  constructor(
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
  ) {
    super(providerModel);
  }

  async incrementCompletedServices(
    providerId: Types.ObjectId,
    amountPiastres: number,
    session: ClientSession,
  ) {
    return this.providerModel.findByIdAndUpdate(
      providerId,
      {
        $inc: {
          totalCompletedServices: 1,
          totalCompletedBookingAmountPiastres: amountPiastres,
        },
      },
      {
        session,
        new: true,
      },
    );
  }
}
