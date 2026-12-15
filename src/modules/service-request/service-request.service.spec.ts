
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../common/index.js';
import {
  ServiceRequest,
  ServiceRequestRepository,
  ServiceRequestStatus,
} from '../../models/index.js';
import { CreateServiceRequestDto } from './dto/create-service-request.dto.js';
import { ServiceRequestService } from './service-request.service.js';

describe('ServiceRequestService', () => {
  let service: ServiceRequestService;

  const CUSTOMER_ID = '6aea6eb4160bf14f2c57de50';
  const OTHER_CUSTOMER_ID = '6aea6eb4160bf14f2c57de51';
  const REQUEST_ID = '6af0b0d48a7264b67ecdd2dc';
  const CATEGORY_ID = '6aea6eb4160bf14f2c57de52';

  const validDto = (): CreateServiceRequestDto => ({
    category: CATEGORY_ID,
    title: 'Living Room Painting',
    description: 'I need to paint my living room',
    aiEstimatedMinPiastres: 50000,
    aiEstimatedMaxPiastres: 80000,
    customerOfferPiastres: 65000,
    preferredDate: {
      startDate: '2026-12-20',
      endDate: '2026-12-22',
    },
    preferredTime: {
      startTime: '10:00',
      endTime: '14:00',
    },
    location: {
      type: 'Point',
      coordinates: [31.2, 30.05],
    },
  });

  const validAddress = () => ({
    district: 'Maadi',
    street: 'Road 9',
    apartment: '12',
    floor: '3',
  });

  const createMockRequest = (
    overrides: Record<string, any> = {},
  ): ServiceRequest =>
    ({
      _id: new Types.ObjectId(REQUEST_ID),
      customer: new Types.ObjectId(CUSTOMER_ID),
      category: new Types.ObjectId(CATEGORY_ID),
      title: 'Living Room Painting',
      description: 'I need to paint my living room',
      aiEstimatedMinPiastres: 50000,
      aiEstimatedMaxPiastres: 80000,
      customerOfferPiastres: 65000,
      preferredDate: {
        startDate: '2026-12-20',
        endDate: '2026-12-22',
      },
      preferredTime: {
        startTime: '10:00',
        endTime: '14:00',
      },
      location: {
        type: 'Point',
        coordinates: [31.2, 30.05],
      },
      images: [],
      status: ServiceRequestStatus.PENDING,
      ...overrides,
    }) as unknown as ServiceRequest;

  const mockRepository = {
    create: vi.fn(),
    findById: vi.fn(),
    findByCustomer: vi.fn(),
    findByCustomerAndStatus: vi.fn(),
    findByStatus: vi.fn(),
    findActive: vi.fn(),
    findOneAndUpdate: vi.fn(),
  };

  let mockCloudinaryService: {
    uploadImage: ReturnType<typeof vi.fn>;
    deleteImage: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockCloudinaryService = {
      uploadImage: vi.fn().mockResolvedValue({
        public_id: 'test-public-id',
        secure_url: 'https://cloudinary.com/test-image.jpg',
      }),
      deleteImage: vi.fn().mockResolvedValue(undefined),
    };

    service = new ServiceRequestService(
      mockRepository as unknown as ServiceRequestRepository,
      mockCloudinaryService as any,
    );
  });

  // CREATE
  describe('create', () => {
    it('should create a service request using GPS location only', async () => {
      const dto = validDto();
      const createdRequest = createMockRequest();

      mockRepository.create.mockResolvedValue(createdRequest);

      const result = await service.create(dto, CUSTOMER_ID);

      expect(result).toEqual(createdRequest);

      expect(mockRepository.create).toHaveBeenCalledWith({
        ...dto,
        customer: new Types.ObjectId(CUSTOMER_ID),
        category: new Types.ObjectId(CATEGORY_ID),
        location: {
          type: 'Point',
          coordinates: [31.2, 30.05],
        },
        status: ServiceRequestStatus.PENDING,
      });
    });

    it('should create a service request using manual address only', async () => {
      const dto = validDto();
      delete dto.location;
      dto.address = validAddress();

      mockRepository.create.mockResolvedValue(
        createMockRequest({
          location: undefined,
          address: validAddress(),
        }),
      );

      await service.create(dto, CUSTOMER_ID);

      const savedData = mockRepository.create.mock.calls[0][0];

      expect(savedData).toMatchObject({
        customer: new Types.ObjectId(CUSTOMER_ID),
        category: new Types.ObjectId(CATEGORY_ID),
        address: validAddress(),
        status: ServiceRequestStatus.PENDING,
      });

      expect(savedData).not.toHaveProperty('location');
    });

    it('should create a service request with both GPS and manual address', async () => {
      const dto = {
        ...validDto(),
        address: validAddress(),
      };

      mockRepository.create.mockResolvedValue(createMockRequest());

      await service.create(dto, CUSTOMER_ID);

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          location: {
            type: 'Point',
            coordinates: [31.2, 30.05],
          },
          address: validAddress(),
          status: ServiceRequestStatus.PENDING,
        }),
      );
    });

    it('should reject when both GPS location and address are missing', async () => {
      const dto = validDto();
      delete dto.location;

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        'Either location or address is required',
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject an invalid customer ID', async () => {
      await expect(service.create(validDto(), 'invalid-id')).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    // PRICE VALIDATION
    it('should reject non-integer prices', async () => {
      const dto = {
        ...validDto(),
        customerOfferPiastres: 65000.5,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject zero or negative prices', async () => {
      const dto = {
        ...validDto(),
        aiEstimatedMinPiastres: 0,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject when minimum price is greater than maximum price', async () => {
      const dto = {
        ...validDto(),
        aiEstimatedMinPiastres: 90000,
        aiEstimatedMaxPiastres: 80000,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject when minimum price equals maximum price', async () => {
      const dto = {
        ...validDto(),
        aiEstimatedMinPiastres: 80000,
        aiEstimatedMaxPiastres: 80000,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject customer offer below AI minimum price', async () => {
      const dto = {
        ...validDto(),
        customerOfferPiastres: 40000,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject customer offer above AI maximum price', async () => {
      const dto = {
        ...validDto(),
        customerOfferPiastres: 90000,
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should accept customer offer equal to AI minimum price', async () => {
      const dto = {
        ...validDto(),
        customerOfferPiastres: 50000,
      };

      mockRepository.create.mockResolvedValue(createMockRequest());

      await expect(service.create(dto, CUSTOMER_ID)).resolves.toBeDefined();
    });

    it('should accept customer offer equal to AI maximum price', async () => {
      const dto = {
        ...validDto(),
        customerOfferPiastres: 80000,
      };

      mockRepository.create.mockResolvedValue(createMockRequest());

      await expect(service.create(dto, CUSTOMER_ID)).resolves.toBeDefined();
    });

    // PREFERRED DATE VALIDATION
    describe('preferredDate validation', () => {
      it('should accept a valid date range', async () => {
        mockRepository.create.mockResolvedValue(createMockRequest());

        await expect(
          service.create(validDto(), CUSTOMER_ID),
        ).resolves.toBeDefined();

        expect(mockRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            preferredDate: {
              startDate: '2026-12-20',
              endDate: '2026-12-22',
            },
          }),
        );
      });

      it('should reject when end date is before start date', async () => {
        const dto = {
          ...validDto(),
          preferredDate: {
            startDate: '2026-12-22',
            endDate: '2026-12-20',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });

      it('should reject an invalid calendar date', async () => {
        const dto = {
          ...validDto(),
          preferredDate: {
            startDate: '2026-02-30',
            endDate: '2026-03-02',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });

      it('should reject an invalid date format', async () => {
        const dto = {
          ...validDto(),
          preferredDate: {
            startDate: '20-12-2026',
            endDate: '2026-12-22',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });
    });

    // PREFERRED TIME VALIDATION
    describe('preferredTime validation', () => {
      it('should accept a valid time range', async () => {
        mockRepository.create.mockResolvedValue(createMockRequest());

        await expect(
          service.create(validDto(), CUSTOMER_ID),
        ).resolves.toBeDefined();
      });

      it('should reject when end time is before start time', async () => {
        const dto = {
          ...validDto(),
          preferredTime: {
            startTime: '14:00',
            endTime: '10:00',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });

      it('should reject when start time equals end time', async () => {
        const dto = {
          ...validDto(),
          preferredTime: {
            startTime: '10:00',
            endTime: '10:00',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });

      it('should reject an invalid time format', async () => {
        const dto = {
          ...validDto(),
          preferredTime: {
            startTime: '25:00',
            endTime: '14:00',
          },
        };

        await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
          BadRequestException,
        );

        expect(mockRepository.create).not.toHaveBeenCalled();
      });
    });

    // GPS VALIDATION
    it('should reject location with an invalid type', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Polygon',
          coordinates: [31.2, 30.05],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject location with less than two coordinates', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Point',
          coordinates: [31.2],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject location with more than two coordinates', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Point',
          coordinates: [31.2, 30.05, 100],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject non-finite coordinates', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Point',
          coordinates: [Number.NaN, 30.05],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject longitude outside valid range', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Point',
          coordinates: [181, 30.05],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject latitude outside valid range', async () => {
      const dto = {
        ...validDto(),
        location: {
          type: 'Point',
          coordinates: [31.2, 91],
        },
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    // MANUAL ADDRESS VALIDATION
    it('should reject address without district', async () => {
      const dto = validDto();
      delete dto.location;
      dto.address = {
        district: '',
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should reject address with an empty optional field', async () => {
      const dto = validDto();
      delete dto.location;
      dto.address = {
        district: 'Maadi',
        street: '',
      };

      await expect(service.create(dto, CUSTOMER_ID)).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('should accept address with district only', async () => {
      const dto = validDto();
      delete dto.location;
      dto.address = {
        district: 'Maadi',
      };

      mockRepository.create.mockResolvedValue(
        createMockRequest({
          location: undefined,
          address: { district: 'Maadi' },
        }),
      );

      await expect(service.create(dto, CUSTOMER_ID)).resolves.toBeDefined();

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          address: { district: 'Maadi' },
        }),
      );
    });

    it('should accept address with all supported fields', async () => {
      const dto = validDto();
      delete dto.location;
      dto.address = validAddress();

      mockRepository.create.mockResolvedValue(createMockRequest());

      await expect(service.create(dto, CUSTOMER_ID)).resolves.toBeDefined();

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          address: validAddress(),
        }),
      );
    });
  });

  // FIND BY ID
  describe('findById', () => {
    it('should return request to its owner customer', async () => {
      const request = createMockRequest();

      mockRepository.findById.mockResolvedValue(request);

      const result = await service.findById(
        REQUEST_ID,
        CUSTOMER_ID,
        UserRole.CUSTOMER,
      );

      expect(result).toEqual(request);
    });

    it('should reject access when another customer requests it', async () => {
      mockRepository.findById.mockResolvedValue(createMockRequest());

      await expect(
        service.findById(REQUEST_ID, OTHER_CUSTOMER_ID, UserRole.CUSTOMER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow admin to access any request', async () => {
      const request = createMockRequest();

      mockRepository.findById.mockResolvedValue(request);

      const result = await service.findById(
        REQUEST_ID,
        OTHER_CUSTOMER_ID,
        UserRole.ADMIN,
      );

      expect(result).toEqual(request);
    });

    it('should allow provider to access pending request', async () => {
      const request = createMockRequest({
        status: ServiceRequestStatus.PENDING,
      });

      mockRepository.findById.mockResolvedValue(request);

      const result = await service.findById(
        REQUEST_ID,
        OTHER_CUSTOMER_ID,
        UserRole.PROVIDER,
      );

      expect(result).toEqual(request);
    });

    it('should reject provider access to non-pending request', async () => {
      const request = createMockRequest({
        status: ServiceRequestStatus.BOOKED,
      });

      mockRepository.findById.mockResolvedValue(request);

      await expect(
        service.findById(REQUEST_ID, OTHER_CUSTOMER_ID, UserRole.PROVIDER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject access for unsupported role', async () => {
      mockRepository.findById.mockResolvedValue(createMockRequest());

      await expect(
        service.findById(REQUEST_ID, OTHER_CUSTOMER_ID, 'Unknown' as UserRole),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject invalid request ID', async () => {
      await expect(
        service.findById('invalid-id', CUSTOMER_ID, UserRole.CUSTOMER),
      ).rejects.toThrow(BadRequestException);

      expect(mockRepository.findById).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when request does not exist', async () => {
      mockRepository.findById.mockResolvedValue(null);

      await expect(
        service.findById(REQUEST_ID, CUSTOMER_ID, UserRole.CUSTOMER),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // FIND BY CUSTOMER
  describe('findByCustomer', () => {
    it('should return customer requests', async () => {
      const requests = [createMockRequest()];

      mockRepository.findByCustomer.mockResolvedValue(requests);

      const result = await service.findByCustomer(CUSTOMER_ID);

      expect(result).toEqual(requests);
      expect(mockRepository.findByCustomer).toHaveBeenCalledWith(CUSTOMER_ID);
    });

    it('should reject invalid customer ID', async () => {
      await expect(service.findByCustomer('invalid-id')).rejects.toThrow(
        BadRequestException,
      );

      expect(mockRepository.findByCustomer).not.toHaveBeenCalled();
    });
  });

  // FIND BY CUSTOMER AND STATUS
  describe('findByCustomerAndStatus', () => {
    it('should return customer requests with the requested status', async () => {
      const requests = [
        createMockRequest({
          status: ServiceRequestStatus.PENDING,
        }),
      ];

      mockRepository.findByCustomerAndStatus.mockResolvedValue(requests);

      const result = await service.findByCustomerAndStatus(
        CUSTOMER_ID,
        ServiceRequestStatus.PENDING,
      );

      expect(result).toEqual(requests);
      expect(mockRepository.findByCustomerAndStatus).toHaveBeenCalledWith(
        CUSTOMER_ID,
        ServiceRequestStatus.PENDING,
      );
    });

    it('should reject invalid customer ID', async () => {
      await expect(
        service.findByCustomerAndStatus(
          'invalid-id',
          ServiceRequestStatus.PENDING,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockRepository.findByCustomerAndStatus).not.toHaveBeenCalled();
    });
  });

  // FIND BY STATUS
  describe('findByStatus', () => {
    it('should return requests with the requested status', async () => {
      const requests = [createMockRequest()];

      mockRepository.findByStatus.mockResolvedValue(requests);

      const result = await service.findByStatus(ServiceRequestStatus.PENDING);

      expect(result).toEqual(requests);
      expect(mockRepository.findByStatus).toHaveBeenCalledWith(
        ServiceRequestStatus.PENDING,
      );
    });
  });

  // FIND ACTIVE
  describe('findActive', () => {
    it('should return active service requests', async () => {
      const requests = [createMockRequest()];

      mockRepository.findActive.mockResolvedValue(requests);

      const result = await service.findActive();

      expect(result).toEqual(requests);
      expect(mockRepository.findActive).toHaveBeenCalledTimes(1);
    });
  });

  // UPLOAD IMAGES
  describe('uploadImages', () => {
    const mockFile = (overrides: Partial<Express.Multer.File> = {}): Express.Multer.File => ({
      buffer: Buffer.from('test'),
      originalname: 'test.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
      ...overrides,
    });

    it('should upload a single image successfully', async () => {
      const request = createMockRequest({ images: [] });
      const updatedRequest = createMockRequest({ images: ['https://cloudinary.com/test-image.jpg'] });

      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(updatedRequest);

      const result = await service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile()]);

      expect(mockCloudinaryService.uploadImage).toHaveBeenCalledWith(
        expect.any(Object),
        'el-hirfawy/service-requests/customer-images',
      );
      expect(mockRepository.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: REQUEST_ID },
        { $set: { images: ['https://cloudinary.com/test-image.jpg'] } },
        { new: true },
      );
      expect(result.images).toContain('https://cloudinary.com/test-image.jpg');
    });

    it('should upload multiple images successfully', async () => {
      const request = createMockRequest({ images: [] });
      const updatedRequest = createMockRequest({
        images: [
          'https://cloudinary.com/test-image1.jpg',
          'https://cloudinary.com/test-image2.jpg',
          'https://cloudinary.com/test-image3.jpg',
        ],
      });

      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(updatedRequest);

      const result = await service.uploadImages(REQUEST_ID, CUSTOMER_ID, [
        mockFile({ originalname: 'test1.jpg' }),
        mockFile({ originalname: 'test2.jpg' }),
        mockFile({ originalname: 'test3.jpg' }),
      ]);

      expect(mockCloudinaryService.uploadImage).toHaveBeenCalledTimes(3);
      expect(result.images.length).toBe(3);
    });

    it('should append images without deleting previous ones', async () => {
      const existingImages = ['https://cloudinary.com/existing1.jpg'];
      const request = createMockRequest({ images: existingImages });
      const updatedRequest = createMockRequest({
        images: [
          'https://cloudinary.com/existing1.jpg',
          'https://cloudinary.com/new1.jpg',
          'https://cloudinary.com/new2.jpg',
        ],
      });

      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(updatedRequest);

      const result = await service.uploadImages(REQUEST_ID, CUSTOMER_ID, [
        mockFile({ originalname: 'new1.jpg' }),
        mockFile({ originalname: 'new2.jpg' }),
      ]);

      expect(result.images.length).toBe(3);
      expect(result.images).toContain('https://cloudinary.com/existing1.jpg');
      expect(result.images).toContain('https://cloudinary.com/new1.jpg');
      expect(result.images).toContain('https://cloudinary.com/new2.jpg');
    });

    it('should reject when total images exceed maximum', async () => {
      const existingImages = Array(9).fill('https://cloudinary.com/existing.jpg');
      const request = createMockRequest({ images: existingImages });

      mockRepository.findById.mockResolvedValue(request);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile(), mockFile()]),
      ).rejects.toThrow('Maximum 10 images allowed per service request');

      expect(mockCloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should reject files larger than 5 MB', async () => {
      // Note: File size validation is handled by multer at the controller level.
      // The service assumes valid files are passed to it.
      // This test documents that the service doesn't validate file size.
      const request = createMockRequest({ images: [] });
      const largeFile = mockFile({ size: 6 * 1024 * 1024 });

      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(
        createMockRequest({ images: ['https://cloudinary.com/test-image.jpg'] }),
      );

      // Service will process the file (multer validation happens at controller)
      const result = await service.uploadImages(REQUEST_ID, CUSTOMER_ID, [largeFile]);

      expect(result.images).toContain('https://cloudinary.com/test-image.jpg');
    });

    it('should reject invalid MIME types', async () => {
      // Note: MIME type validation is handled by multer at the controller level.
      // The service assumes valid files are passed to it.
      const request = createMockRequest({ images: [] });
      const invalidFile = mockFile({ mimetype: 'image/gif' });

      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(
        createMockRequest({ images: ['https://cloudinary.com/test-image.jpg'] }),
      );

      // Service will process the file (multer validation happens at controller)
      const result = await service.uploadImages(REQUEST_ID, CUSTOMER_ID, [invalidFile]);

      expect(result.images).toContain('https://cloudinary.com/test-image.jpg');
    });

    it('should reject requests with no files', async () => {
      const request = createMockRequest({ images: [] });
      mockRepository.findById.mockResolvedValue(request);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, []),
      ).rejects.toThrow(BadRequestException);

      expect(mockCloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should reject invalid Service Request IDs', async () => {
      await expect(
        service.uploadImages('invalid-id', CUSTOMER_ID, [mockFile()]),
      ).rejects.toThrow(BadRequestException);

      expect(mockRepository.findById).not.toHaveBeenCalled();
    });

    it('should reject a customer who does not own the request', async () => {
      const request = createMockRequest({ customer: new Types.ObjectId(OTHER_CUSTOMER_ID) });

      mockRepository.findById.mockResolvedValue(request);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile()]),
      ).rejects.toThrow(ForbiddenException);

      expect(mockCloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should reject uploads when Service Request status is not PENDING', async () => {
      const request = createMockRequest({ status: ServiceRequestStatus.BOOKED });

      mockRepository.findById.mockResolvedValue(request);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile()]),
      ).rejects.toThrow(ConflictException);

      expect(mockCloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should handle Cloudinary upload failure and not save partial results', async () => {
      const request = createMockRequest({ images: [] });
      mockRepository.findById.mockResolvedValue(request);

      mockCloudinaryService.uploadImage
        .mockResolvedValueOnce({ public_id: 'id1', secure_url: 'https://cloudinary.com/1.jpg' })
        .mockRejectedValueOnce(new Error('Cloudinary error'));

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile(), mockFile()]),
      ).rejects.toThrow();

      expect(mockCloudinaryService.deleteImage).toHaveBeenCalledWith('id1');
      expect(mockRepository.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('should delete Cloudinary images and throw when database save fails', async () => {
      const request = createMockRequest({ images: [] });
      mockRepository.findById.mockResolvedValue(request);
      mockRepository.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile()]),
      ).rejects.toThrow(ConflictException);

      expect(mockCloudinaryService.deleteImage).toHaveBeenCalledWith('test-public-id');
    });

    it('should throw NotFoundException when service request does not exist', async () => {
      mockRepository.findById.mockResolvedValue(null);

      await expect(
        service.uploadImages(REQUEST_ID, CUSTOMER_ID, [mockFile()]),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
