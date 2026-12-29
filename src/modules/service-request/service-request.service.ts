import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { UserRole } from '../../common/index.js';
import {
  ServiceRequest,
  ServiceRequestRepository,
  ServiceRequestStatus,
} from '../../models/index.js';
import { CreateServiceRequestDto } from './dto/create-service-request.dto.js';
import { CloudinaryService } from '../../common/helpers/cloudinary.service.js';

const CUSTOMER_IMAGES_FOLDER = 'el-hirfawy/service-requests/customer-images';
const MAX_IMAGES_PER_REQUEST = 10;

@Injectable()
export class ServiceRequestService {
  constructor(
    private readonly serviceRequestRepository: ServiceRequestRepository,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  private validateId(id: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid service request ID');
    }
  }

  private validatePrices(
    minPrice: number,
    maxPrice: number,
    customerOffer: number,
  ): void {
    const isValidAmount = (value: number) =>
      Number.isFinite(value) &&
      Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;

    if (
      !isValidAmount(minPrice) ||
      !isValidAmount(maxPrice) ||
      !isValidAmount(customerOffer)
    ) {
      throw new BadRequestException(
        'Prices must be valid EGP amounts with at most 2 decimal places',
      );
    }

    if (minPrice <= 0 || maxPrice <= 0 || customerOffer <= 0) {
      throw new BadRequestException('Prices must be greater than zero');
    }

    if (minPrice >= maxPrice) {
      throw new BadRequestException(
        'AI minimum price must be less than maximum price',
      );
    }

    if (customerOffer < minPrice || customerOffer > maxPrice) {
      throw new BadRequestException(
        'Customer offer must be within the AI estimated price range',
      );
    }
  }

  private validateLocation(
    location: NonNullable<CreateServiceRequestDto['location']>,
  ): void {
    if (
      location.type !== 'Point' ||
      !Array.isArray(location.coordinates) ||
      location.coordinates.length !== 2
    ) {
      throw new BadRequestException('Invalid GeoJSON location');
    }

    const [longitude, latitude] = location.coordinates;

    if (
      typeof longitude !== 'number' ||
      typeof latitude !== 'number' ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude)
    ) {
      throw new BadRequestException(
        'Location coordinates must be valid numbers',
      );
    }

    if (
      longitude < -180 ||
      longitude > 180 ||
      latitude < -90 ||
      latitude > 90
    ) {
      throw new BadRequestException(
        'Location coordinates are out of valid range',
      );
    }
  }

  private validateAddress(
    address: NonNullable<CreateServiceRequestDto['address']>,
  ): void {
    if (
      typeof address !== 'object' ||
      Array.isArray(address) ||
      typeof address.district !== 'string' ||
      !address.district.trim()
    ) {
      throw new BadRequestException('Address district is required');
    }

    const optionalFields = [address.street, address.apartment, address.floor];

    for (const field of optionalFields) {
      if (field !== undefined && (typeof field !== 'string' || !field.trim())) {
        throw new BadRequestException(
          'Optional address fields must be non-empty strings',
        );
      }
    }
  }

  private validatePreferredDate(
    preferredDate: CreateServiceRequestDto['preferredDate'],
  ): void {
    const { startDate, endDate } = preferredDate;

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (!datePattern.test(startDate) || !datePattern.test(endDate)) {
      throw new BadRequestException('Dates must be in YYYY-MM-DD format');
    }

    const isValidDate = (value: string): boolean => {
      const date = new Date(`${value}T00:00:00.000Z`);

      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    };

    if (!isValidDate(startDate) || !isValidDate(endDate)) {
      throw new BadRequestException('Invalid calendar date');
    }

    if (endDate < startDate) {
      throw new BadRequestException('End date cannot be before start date');
    }
  }

  private validatePreferredTime(
    preferredTime: CreateServiceRequestDto['preferredTime'],
  ): void {
    const { startTime, endTime } = preferredTime;

    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

    if (!timePattern.test(startTime) || !timePattern.test(endTime)) {
      throw new BadRequestException('Times must be in HH:mm format');
    }

    if (endTime <= startTime) {
      throw new BadRequestException('End time must be after start time');
    }
  }

  async create(
    createDto: CreateServiceRequestDto,
    customerId: string,
  ): Promise<ServiceRequest> {
    this.validateId(customerId);

    this.validatePrices(
      createDto.aiEstimatedMin,
      createDto.aiEstimatedMax,
      createDto.customerOffer,
    );

    this.validatePreferredDate(createDto.preferredDate);
    this.validatePreferredTime(createDto.preferredTime);

    const hasLocation =
      createDto.location !== undefined && createDto.location !== null;

    const hasAddress =
      createDto.address !== undefined && createDto.address !== null;

    if (!hasLocation && !hasAddress) {
      throw new BadRequestException('Either location or address is required');
    }

    if (hasLocation) {
      this.validateLocation(createDto.location!);
    }

    if (hasAddress) {
      this.validateAddress(createDto.address!);
    }

    const { location, address, ...requestFields } = createDto;

    return this.serviceRequestRepository.create({
      ...requestFields,
      customer: new Types.ObjectId(customerId),
      category: new Types.ObjectId(createDto.category),
      ...(hasLocation
        ? {
            location: {
              type: 'Point',
              coordinates: [location!.coordinates[0], location!.coordinates[1]],
            },
          }
        : {}),
      ...(hasAddress ? { address } : {}),
      status: ServiceRequestStatus.PENDING,
    });
  }

  async findById(
    id: string,
    userId: string,
    userRole: UserRole,
  ): Promise<ServiceRequest> {
    this.validateId(id);
    const serviceRequest = await this.serviceRequestRepository.findById(id);

    if (!serviceRequest) {
      throw new NotFoundException('Service request not found');
    }

    if (userRole === UserRole.ADMIN) {
      return serviceRequest;
    }

    if (userRole === UserRole.CUSTOMER) {
      if (serviceRequest.customer.toString() !== userId.toString()) {
        throw new ForbiddenException('Access denied');
      }
      return serviceRequest;
    }

    if (userRole === UserRole.PROVIDER) {
      if (serviceRequest.status !== ServiceRequestStatus.PENDING) {
        throw new ForbiddenException('Access denied');
      }
      return serviceRequest;
    }

    throw new ForbiddenException('Access denied');
  }

  async findByCustomer(customerId: string): Promise<ServiceRequest[]> {
    this.validateId(customerId);

    return this.serviceRequestRepository.findByCustomer(customerId);
  }

  async findByCustomerAndStatus(
    customerId: string,
    status: ServiceRequestStatus,
  ): Promise<ServiceRequest[]> {
    this.validateId(customerId);

    return this.serviceRequestRepository.findByCustomerAndStatus(
      customerId,
      status,
    );
  }

  async findByStatus(status: ServiceRequestStatus): Promise<ServiceRequest[]> {
    return this.serviceRequestRepository.findByStatus(status);
  }

  async findActive(): Promise<ServiceRequest[]> {
    return this.serviceRequestRepository.findActive();
  }

  // Upload customer images for a service request
  async uploadImages(
    requestId: string,
    customerId: string,
    files: Express.Multer.File[],
  ): Promise<ServiceRequest> {
    this.validateId(requestId);
    this.validateId(customerId);

    if (!files || files.length === 0) {
      throw new BadRequestException('No files uploaded');
    }

    // Check total image count would not exceed limit
    const existingRequest =
      await this.serviceRequestRepository.findById(requestId);
    if (!existingRequest) {
      throw new NotFoundException('Service request not found');
    }

    // Verify ownership
    if (existingRequest.customer.toString() !== customerId.toString()) {
      throw new ForbiddenException(
        'You can only upload images to your own service requests',
      );
    }

    // Check status - only allow uploads for PENDING requests (customer can still make changes)
    if (existingRequest.status !== ServiceRequestStatus.PENDING) {
      throw new ConflictException(
        'Images can only be uploaded while the service request is pending',
      );
    }

    const currentImageCount = existingRequest.images?.length || 0;
    if (currentImageCount + files.length > MAX_IMAGES_PER_REQUEST) {
      throw new BadRequestException(
        `Maximum ${MAX_IMAGES_PER_REQUEST} images allowed per service request. Currently has ${currentImageCount}.`,
      );
    }

    // Upload all images to Cloudinary
    const uploadedImages: { public_id: string; secure_url: string }[] = [];
    try {
      for (const file of files) {
        const result = await this.cloudinaryService.uploadImage(
          file,
          CUSTOMER_IMAGES_FOLDER,
        );
        uploadedImages.push(result);
      }
    } catch (error) {
      // Cleanup any successfully uploaded images from this batch
      for (const uploaded of uploadedImages) {
        try {
          await this.cloudinaryService.deleteImage(uploaded.public_id);
        } catch (cleanupError) {
          console.error('Failed to cleanup Cloudinary image:', cleanupError);
        }
      }
      throw error;
    }

    // Save the URLs to the service request
    const newImageUrls = uploadedImages.map((img) => img.secure_url);
    const updatedImages = [...(existingRequest.images || []), ...newImageUrls];

    const updatedRequest = await this.serviceRequestRepository.findOneAndUpdate(
      { _id: requestId },
      { $set: { images: updatedImages } },
      { new: true },
    );

    if (!updatedRequest) {
      // Cleanup all uploaded images if DB save fails
      for (const uploaded of uploadedImages) {
        try {
          await this.cloudinaryService.deleteImage(uploaded.public_id);
        } catch (cleanupError) {
          console.error(
            'Failed to cleanup Cloudinary image after DB failure:',
            cleanupError,
          );
        }
      }
      throw new ConflictException('Failed to save images to service request');
    }

    return updatedRequest;
  }
}
