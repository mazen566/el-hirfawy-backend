import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { QueryFilter, Types } from 'mongoose';
import { UserRole, VerificationStatus } from '../../common/index.js';
import {
  Provider,
  ProviderRepository,
  UserRepository,
} from '../../models/index.js';

@Injectable()
export class ProviderService {
  private readonly SEARCH_RADIUS = 15000; // 15 KM in meters

  constructor(
    private readonly providerRepository: ProviderRepository,
    private readonly userRepository: UserRepository,
  ) {}

  async getNearbyProviders(customerId: Types.ObjectId) {
    // 1. Get customer
    const customer = await this.userRepository.getOne(
      {
        _id: customerId,
        role: UserRole.CUSTOMER,
      },
      {
        location: 1,
      },
    );

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    // 2. Validate customer location
    const location = customer.location;

    if (
      !location ||
      location.type !== 'Point' ||
      !Array.isArray(location.coordinates) ||
      location.coordinates.length !== 2
    ) {
      throw new BadRequestException('Customer location is not available');
    }

    const [longitude, latitude] = location.coordinates;

    if (
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      longitude < -180 ||
      longitude > 180 ||
      latitude < -90 ||
      latitude > 90
    ) {
      throw new BadRequestException('Invalid customer location');
    }

    // 3. Find providers within 15 KM
    const filter = {
      verificationStatus: VerificationStatus.APPROVED,
      location: {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [longitude, latitude],
          },
          $maxDistance: this.SEARCH_RADIUS,
        },
      },
    } as QueryFilter<Provider>;

    const providers = await this.providerRepository.getAll(
      filter,
      {
        _id: 1,
        firstName: 1,
        lastName: 1,
        address: 1,
        location: 1,
        service: 1,
        experience: 1,
        bio: 1,
        ratingAvg: 1,
        ratingCount: 1,
        availabilityStatus: 1,
      },
      {},
      {
        page: 1,
        limit: 100,
      },
    );

    // 4. Calculate distance for each provider
    return providers.map((provider) => {
      const [providerLongitude, providerLatitude] =
        provider.location!.coordinates;

      const distanceInKm = this.calculateDistance(
        latitude,
        longitude,
        providerLatitude,
        providerLongitude,
      );

      return {
        ...provider.toObject(),
        distanceInKm: Number(distanceInKm.toFixed(2)),
      };
    });
  }

  private calculateDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const earthRadius = 6371;

    const toRadians = (degree: number) => (degree * Math.PI) / 180;

    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) ** 2;

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return earthRadius * c;
  }
}
