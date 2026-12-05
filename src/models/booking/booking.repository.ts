import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Booking } from './booking.schema.js';

@Injectable()
export class BookingRepository {
  constructor(
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<Booking>,
  ) {}

  async findById(id: string, session?: ClientSession) {
    return this.bookingModel
      .findById(id)
      .session(session ?? null)
      .lean();
  }

  async findByOfferId(offerId: string) {
    return this.bookingModel.findOne({ offerId }).lean();
  }

  async findByServiceRequestId(serviceRequestId: string) {
    return this.bookingModel.findOne({ serviceRequestId }).lean();
  }

  async findByCustomer(customerId: string) {
    console.log('Searching customerId:', customerId);

    const result = await this.bookingModel
      .find({
        customerId: new Types.ObjectId(customerId),
      })
      .sort({ createdAt: -1 })
      .lean();

    console.log('Customer bookings found:', result.length);

    return result;
  }

  async findByProvider(providerId: string) {
    console.log('Searching providerId:', providerId);

    const result = await this.bookingModel
      .find({
        providerId: new Types.ObjectId(providerId),
      })
      .sort({ createdAt: -1 })
      .lean();

    console.log('Provider bookings found:', result.length);

    return result;
  }

  async create(data: Partial<Booking>, session?: ClientSession) {
    const booking = new this.bookingModel(data);
    return booking.save({ session });
  }

  // async findOneAndUpdate(
  //   filter: Record<string, unknown>,
  //   update: Record<string, unknown>,
  //   options: {
  //     new?: boolean;
  //     session?: ClientSession;
  //   } = {},
  // ) {
  //   return this.bookingModel
  //     .findOneAndUpdate(filter, update, {
  //       ...options,
  //       new: options.new ?? true,
  //       runValidators: true,
  //     })
  //     .lean();
  // }

  async findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options: {
      session?: ClientSession;
      returnDocument?: 'before' | 'after';
    } = {},
  ) {
    return this.bookingModel
      .findOneAndUpdate(filter, update, {
        ...options,
        returnDocument: options.returnDocument ?? 'after',
        runValidators: true,
      })
      .lean();
  }
}
