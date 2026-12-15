import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { v2 as cloudinary } from 'cloudinary';
import { Types } from 'mongoose';
import { CloudinaryService, UserRole } from '../../common/index.js';
import { ProviderRepository, UserRepository } from '../../models/index.js';
import { AiVerificationService } from '../ai/ai.service.js';
import { UserService } from './user.service.js';

const mocks = vi.hoisted(() => ({
  validateImage: vi.fn(),
}));

vi.mock('../../common/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../common/index.js')>();

  return {
    ...actual,
    validateImage: mocks.validateImage,
  };
});

describe('UserService', () => {
  let userService: UserService;

  let userRepository: {
    getOne: ReturnType<typeof vi.fn>;
    getAllUsers: ReturnType<typeof vi.fn>;
  };

  let providerRepository: {
    getOne: ReturnType<typeof vi.fn>;
  };

  let cloudinaryService: {
    uploadImage: ReturnType<typeof vi.fn>;
    deleteImage: ReturnType<typeof vi.fn>;
  };

  let aiVerificationService: {
    verifyIdentity: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    userRepository = {
      getOne: vi.fn(),
      getAllUsers: vi.fn(),
    };

    providerRepository = {
      getOne: vi.fn(),
    };

    cloudinaryService = {
      uploadImage: vi.fn(),
      deleteImage: vi.fn(),
    };

    aiVerificationService = {
      verifyIdentity: vi.fn(),
    };

    mocks.validateImage.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: UserRepository, useValue: userRepository },
        { provide: ProviderRepository, useValue: providerRepository },
        { provide: CloudinaryService, useValue: cloudinaryService },
        { provide: AiVerificationService, useValue: aiVerificationService },
      ],
    }).compile();

    userService = module.get<UserService>(UserService);
  });

  // ============================================
  // COMPLETE PROFILE
  // ============================================

  describe('completeProfile', () => {
    const userId = 'provider-id';

    const address = {
      district: 'Oseem',
      street: 'Main Street',
      apartment: '12',
      floor: '2',
    };

    const providerBody = {
      address,
      service: 'Painting',
      experience: 5,
      bio: 'Experienced painter',
    };

    it('should complete provider profile successfully', async () => {
      const provider = {
        address: null,
        service: null,
        experience: null,
        bio: null,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      providerRepository.getOne.mockResolvedValue(provider);

      const result = await userService.completeProfile(
        userId,
        providerBody as any,
      );

      expect(providerRepository.getOne).toHaveBeenCalledWith({
        _id: userId,
      });

      expect(provider.service).toBe(providerBody.service);
      expect(provider.experience).toBe(providerBody.experience);
      expect(provider.bio).toBe(providerBody.bio);
      expect(provider.address).toEqual(address);

      expect(provider.save).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Profile completed successfully',
        data: {
          service: providerBody.service,
          experience: providerBody.experience,
          bio: providerBody.bio,
          address,
          location: null,
        },
      });
    });

    it('should preserve existing address fields when updating district', async () => {
      const provider = {
        address: {
          district: 'Old District',
          street: 'Main Street',
          apartment: '12',
          floor: '2',
        },
        service: null,
        experience: null,
        bio: null,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      providerRepository.getOne.mockResolvedValue(provider);

      const body = {
        service: 'Painting',
        experience: 3,
        bio: 'Professional painter',
        address: {
          district: 'Sheikh Zayed',
        },
      };

      await userService.completeProfile(userId, body as any);

      expect(provider.address).toEqual({
        district: 'Sheikh Zayed',
        street: 'Main Street',
        apartment: '12',
        floor: '2',
      });

      expect(provider.save).toHaveBeenCalled();
    });

    it('should update location when provided', async () => {
      const provider = {
        address: null,
        service: null,
        experience: null,
        bio: null,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      providerRepository.getOne.mockResolvedValue(provider);

      const body = {
        ...providerBody,
        location: {
          latitude: 30.123,
          longitude: 31.123,
        },
      };

      await userService.completeProfile(userId, body as any);

      expect(provider.location).toEqual({
        type: 'Point',
        coordinates: [31.123, 30.123],
      });

      expect(provider.save).toHaveBeenCalled();
    });

    it('should keep existing location when location is not provided', async () => {
      const existingLocation = {
        type: 'Point',
        coordinates: [31.123, 30.123],
      };

      const provider = {
        address: null,
        service: null,
        experience: null,
        bio: null,
        location: existingLocation,
        save: vi.fn().mockResolvedValue(undefined),
      };

      providerRepository.getOne.mockResolvedValue(provider);

      await userService.completeProfile(userId, providerBody as any);

      expect(provider.location).toEqual(existingLocation);
    });

    it('should throw NotFoundException when provider does not exist', async () => {
      providerRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.completeProfile(userId, providerBody as any),
      ).rejects.toThrow(NotFoundException);

      expect(providerRepository.getOne).toHaveBeenCalledWith({
        _id: userId,
      });
    });
  });

  // ============================================
  // UPDATE ADDRESS AND LOCATION
  // ============================================

  describe('updateAddressLocation', () => {
    const userId = 'user-id';

    const fullAddress = {
      district: 'Oseem',
      street: 'Main Street',
      apartment: '12',
      floor: '2',
    };

    const location = {
      latitude: 30.123,
      longitude: 31.123,
    };

    it('should update customer address and location successfully', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        address: null,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      const body = {
        address: fullAddress,
        location,
      };

      const result = await userService.updateAddressLocation(
        userId,
        body as any,
      );

      expect(user.address).toEqual(fullAddress);

      expect(user.location).toEqual({
        type: 'Point',
        coordinates: [location.longitude, location.latitude],
      });

      expect(user.save).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Address and location updated successfully',
        data: {
          address: fullAddress,
          location: {
            type: 'Point',
            coordinates: [location.longitude, location.latitude],
          },
        },
      });
    });

    it('should throw BadRequestException when customer address is incomplete', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      const body = {
        address: {
          district: 'Oseem',
          street: 'Main Street',
          apartment: '12',
        },
        location,
      };

      await expect(
        userService.updateAddressLocation(userId, body as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when customer location is missing', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      await expect(
        userService.updateAddressLocation(userId, {
          address: fullAddress,
        } as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
    });

    it('should update provider address successfully', async () => {
      const user = {
        role: UserRole.PROVIDER,
        address: null,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      const body = {
        address: {
          district: 'Oseem',
        },
      };

      const result = await userService.updateAddressLocation(
        userId,
        body as any,
      );

      expect(user.address).toEqual({
        district: 'Oseem',
        street: null,
        apartment: null,
        floor: null,
      });

      expect(user.save).toHaveBeenCalled();

      expect(result.data.address).toEqual(user.address);
    });

    it('should preserve existing provider address fields', async () => {
      const user = {
        role: UserRole.PROVIDER,
        address: {
          district: 'Old District',
          street: 'Main Street',
          apartment: '12',
          floor: '2',
        },
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      await userService.updateAddressLocation(userId, {
        address: {
          district: 'Sheikh Zayed',
        },
      } as any);

      expect(user.address).toEqual({
        district: 'Sheikh Zayed',
        street: 'Main Street',
        apartment: '12',
        floor: '2',
      });
    });

    it('should update provider location without changing address', async () => {
      const existingAddress = {
        district: 'Oseem',
        street: 'Main Street',
        apartment: '12',
        floor: '2',
      };

      const user = {
        role: UserRole.PROVIDER,
        address: existingAddress,
        location: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      await userService.updateAddressLocation(userId, { location } as any);

      expect(user.address).toEqual(existingAddress);

      expect(user.location).toEqual({
        type: 'Point',
        coordinates: [location.longitude, location.latitude],
      });
    });

    it('should throw BadRequestException when provider address has no district and no existing district', async () => {
      const user = {
        role: UserRole.PROVIDER,
        address: null,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      await expect(
        userService.updateAddressLocation(userId, {
          address: {
            street: 'Main Street',
          },
        } as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when no address or location is provided', async () => {
      const user = {
        role: UserRole.PROVIDER,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      await expect(
        userService.updateAddressLocation(userId, {} as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when user does not exist', async () => {
      userRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.updateAddressLocation(userId, { location } as any),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for unsupported user role', async () => {
      const user = {
        role: UserRole.ADMIN,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      await expect(
        userService.updateAddressLocation(userId, { location } as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
    });
  });

  // ============================================
  // EDIT PROFILE
  // ============================================

  describe('editProfile', () => {
    const userId = 'user-id';

    it('should update customer common fields successfully', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        firstName: 'Ahmed',
        lastName: 'Mohamed',
        phone: '01000000000',
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      const body = {
        firstName: 'Ali',
        lastName: 'Hassan',
      };

      const result = await userService.editProfile(userId, body as any);

      expect(user.firstName).toBe('Ali');
      expect(user.lastName).toBe('Hassan');
      expect(user.phone).toBe('01000000000');

      expect(user.save).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Profile updated successfully',
        data: {
          firstName: 'Ali',
          lastName: 'Hassan',
          phone: '01000000000',
        },
      });
    });

    it('should update customer phone successfully when phone is not used', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        firstName: 'Ahmed',
        lastName: 'Mohamed',
        phone: '01000000000',
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne
        .mockResolvedValueOnce(user)
        .mockResolvedValueOnce(null);

      await userService.editProfile(userId, { phone: '01111111111' } as any);

      expect(userRepository.getOne).toHaveBeenNthCalledWith(2, {
        phone: '01111111111',
        _id: { $ne: userId },
      });

      expect(user.phone).toBe('01111111111');
      expect(user.save).toHaveBeenCalled();
    });

    it('should throw ConflictException when phone is already used', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        phone: '01000000000',
        save: vi.fn(),
      };

      userRepository.getOne
        .mockResolvedValueOnce(user)
        .mockResolvedValueOnce({ _id: 'another-user' });

      await expect(
        userService.editProfile(userId, { phone: '01111111111' } as any),
      ).rejects.toThrow(ConflictException);

      expect(user.save).not.toHaveBeenCalled();
    });

    it('should not check phone uniqueness when phone is unchanged', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        phone: '01000000000',
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);

      await userService.editProfile(userId, { phone: '01000000000' } as any);

      expect(userRepository.getOne).toHaveBeenCalledTimes(1);
      expect(user.save).toHaveBeenCalled();
    });

    it('should update provider common and provider-specific fields', async () => {
      const user = {
        role: UserRole.PROVIDER,
      };

      const provider = {
        firstName: 'Ahmed',
        lastName: 'Mohamed',
        phone: '01000000000',
        bio: 'Old bio',
        experience: 2,
        address: {
          district: 'Oseem',
          street: 'Main Street',
          apartment: '12',
          floor: '2',
        },
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue(user);
      providerRepository.getOne.mockResolvedValue(provider);

      const body = {
        firstName: 'Ali',
        lastName: 'Hassan',
        bio: 'Professional painter',
        experience: 5,
        address: {
          district: 'Sheikh Zayed',
        },
      };

      const result = await userService.editProfile(userId, body as any);

      expect(providerRepository.getOne).toHaveBeenCalledWith({
        _id: userId,
      });

      expect(provider.firstName).toBe('Ali');
      expect(provider.lastName).toBe('Hassan');
      expect(provider.bio).toBe('Professional painter');
      expect(provider.experience).toBe(5);

      expect(provider.address).toEqual({
        district: 'Sheikh Zayed',
        street: 'Main Street',
        apartment: '12',
        floor: '2',
      });

      expect(provider.save).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Profile updated successfully',
        data: {
          firstName: 'Ali',
          lastName: 'Hassan',
          phone: '01000000000',
          bio: 'Professional painter',
          experience: 5,
          address: provider.address,
        },
      });
    });

    it('should update provider phone when it is not used', async () => {
      const user = {
        role: UserRole.PROVIDER,
        phone: '01000000000',
      };

      const provider = {
        phone: '01000000000',
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne
        .mockResolvedValueOnce(user)
        .mockResolvedValueOnce(null);

      providerRepository.getOne.mockResolvedValue(provider);

      await userService.editProfile(userId, { phone: '01111111111' } as any);

      expect(provider.phone).toBe('01111111111');
      expect(provider.save).toHaveBeenCalled();
    });

    it('should update only provider bio without changing other fields', async () => {
      const provider = {
        firstName: 'Ahmed',
        lastName: 'Mohamed',
        phone: '01000000000',
        bio: 'Old bio',
        experience: 3,
        address: {
          district: 'Oseem',
          street: 'Main Street',
          apartment: '12',
          floor: '2',
        },
        save: vi.fn().mockResolvedValue(undefined),
      };

      userRepository.getOne.mockResolvedValue({
        role: UserRole.PROVIDER,
      });

      providerRepository.getOne.mockResolvedValue(provider);

      await userService.editProfile(userId, { bio: 'New bio' } as any);

      expect(provider.bio).toBe('New bio');
      expect(provider.experience).toBe(3);

      expect(provider.address.district).toBe('Oseem');
      expect(provider.firstName).toBe('Ahmed');

      expect(provider.save).toHaveBeenCalled();
    });

    it('should throw BadRequestException when customer tries to update provider fields', async () => {
      const user = {
        role: UserRole.CUSTOMER,
        save: vi.fn(),
      };

      userRepository.getOne.mockResolvedValue(user);

      await expect(
        userService.editProfile(userId, { bio: 'New bio' } as any),
      ).rejects.toThrow(BadRequestException);

      expect(user.save).not.toHaveBeenCalled();
      expect(providerRepository.getOne).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when request body is empty', async () => {
      userRepository.getOne.mockResolvedValue({
        role: UserRole.CUSTOMER,
      });

      await expect(userService.editProfile(userId, {} as any)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException when user does not exist', async () => {
      userRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.editProfile(userId, { firstName: 'Ahmed' } as any),
      ).rejects.toThrow(NotFoundException);

      expect(providerRepository.getOne).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when provider profile does not exist', async () => {
      userRepository.getOne.mockResolvedValue({
        role: UserRole.PROVIDER,
      });

      providerRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.editProfile(userId, { bio: 'New bio' } as any),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ============================================
  // GET ALL USERS
  // ============================================

  describe('getAllUsers', () => {
    it('should retrieve all users successfully', async () => {
      const users = [
        { _id: 'user-1', firstName: 'Ahmed' },
        { _id: 'user-2', firstName: 'Mohamed' },
      ];

      userRepository.getAllUsers.mockResolvedValue(users);

      const result = await userService.getAllUsers();

      expect(userRepository.getAllUsers).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Users retrieved successfully',
        count: 2,
        data: users,
      });
    });

    it('should return empty data when no users exist', async () => {
      userRepository.getAllUsers.mockResolvedValue([]);

      const result = await userService.getAllUsers();

      expect(result).toEqual({
        message: 'Users retrieved successfully',
        count: 0,
        data: [],
      });
    });
  });

  // ============================================
  // GET USER BY ID
  // ============================================

  describe('getUserById', () => {
    const userId = new Types.ObjectId().toString();

    it('should retrieve user by ID successfully', async () => {
      const user = {
        _id: userId,
        firstName: 'Ahmed',
        email: 'test@example.com',
      };

      userRepository.getOne.mockResolvedValue(user);

      const result = await userService.getUserById(userId);

      expect(userRepository.getOne).toHaveBeenCalledWith(
        { _id: userId },
        {
          password: 0,
          otp: 0,
          otpExpiry: 0,
          refreshToken: 0,
        },
      );

      expect(result).toEqual({
        message: 'User retrieved successfully',
        data: user,
      });
    });

    it('should throw BadRequestException when user ID is invalid', async () => {
      await expect(userService.getUserById('invalid-id')).rejects.toThrow(
        BadRequestException,
      );

      expect(userRepository.getOne).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when user does not exist', async () => {
      userRepository.getOne.mockResolvedValue(null);

      await expect(userService.getUserById(userId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ============================================
  // UPLOAD IDENTITY IMAGES
  // ============================================

  describe('uploadIdentityImages', () => {
    const userId = 'provider-id';

    const idCardFile = {
      originalname: 'id-card.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('id-card-image'),
    } as Express.Multer.File;

    const selfieFile = {
      originalname: 'selfie.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('selfie-image'),
    } as Express.Multer.File;

    const files = {
      idCardImage: [idCardFile],
      selfieImage: [selfieFile],
    };

    it('should upload identity images and save AI decision successfully', async () => {
      const provider = {
        idCardImageKey: null,
        selfieImageKey: null,
        aiResult: null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      const idCardUpload = {
        public_id: 'identity/id-card-123',
        secure_url: 'https://cloudinary.com/id-card.jpg',
      };

      const selfieUpload = {
        public_id: 'identity/selfie-123',
        secure_url: 'https://cloudinary.com/selfie.jpg',
      };

      providerRepository.getOne.mockResolvedValue(provider);

      aiVerificationService.verifyIdentity.mockResolvedValue({
        success: true,
        similarity_score: 0.8121,
        decision: 'not_calibrated',
        message: 'Identity analyzed successfully',
      });

      cloudinaryService.uploadImage
        .mockResolvedValueOnce(idCardUpload)
        .mockResolvedValueOnce(selfieUpload);

      const result = await userService.uploadIdentityImages(userId, files);

      expect(providerRepository.getOne).toHaveBeenCalledWith({
        _id: userId,
      });

      expect(mocks.validateImage).toHaveBeenCalledTimes(2);

      expect(aiVerificationService.verifyIdentity).toHaveBeenCalledWith(
        idCardFile,
        selfieFile,
      );

      expect(cloudinaryService.uploadImage).toHaveBeenCalledTimes(2);

      expect(cloudinaryService.uploadImage).toHaveBeenNthCalledWith(
        1,
        idCardFile,
        'el-hirfawy/identity/id-cards',
      );

      expect(cloudinaryService.uploadImage).toHaveBeenNthCalledWith(
        2,
        selfieFile,
        'el-hirfawy/identity/selfies',
      );

      expect(provider.idCardImageKey).toBe(idCardUpload.public_id);
      expect(provider.selfieImageKey).toBe(selfieUpload.public_id);
      expect(provider.aiResult).toBe('not_calibrated');

      expect(provider.save).toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Identity images uploaded and analyzed successfully',
        data: {
          idCardImage: idCardUpload,
          selfieImage: selfieUpload,
          aiResult: 'not_calibrated',
          aiMessage: 'Identity analyzed successfully',
        },
      });
    });

    it('should throw BadRequestException when one or both images are missing', async () => {
      await expect(
        userService.uploadIdentityImages(userId, {
          idCardImage: [idCardFile],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(providerRepository.getOne).not.toHaveBeenCalled();
      expect(aiVerificationService.verifyIdentity).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when provider does not exist', async () => {
      providerRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.uploadIdentityImages(userId, files),
      ).rejects.toThrow(NotFoundException);

      expect(mocks.validateImage).not.toHaveBeenCalled();
      expect(aiVerificationService.verifyIdentity).not.toHaveBeenCalled();
    });

    it('should reject when image validation fails', async () => {
      providerRepository.getOne.mockResolvedValue({
        save: vi.fn(),
      });

      mocks.validateImage.mockRejectedValueOnce(
        new BadRequestException('Invalid image'),
      );

      await expect(
        userService.uploadIdentityImages(userId, files),
      ).rejects.toThrow(BadRequestException);

      expect(aiVerificationService.verifyIdentity).not.toHaveBeenCalled();
      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when AI verification fails', async () => {
      providerRepository.getOne.mockResolvedValue({
        save: vi.fn(),
      });

      aiVerificationService.verifyIdentity.mockResolvedValue({
        success: false,
        decision: 'failed',
        message: 'Verification failed',
      });

      await expect(
        userService.uploadIdentityImages(userId, files),
      ).rejects.toThrow(BadRequestException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when AI decision is missing', async () => {
      providerRepository.getOne.mockResolvedValue({
        save: vi.fn(),
      });

      aiVerificationService.verifyIdentity.mockResolvedValue({
        success: true,
        decision: '',
        message: 'Invalid decision',
      });

      await expect(
        userService.uploadIdentityImages(userId, files),
      ).rejects.toThrow(BadRequestException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException when AI decision is not a string', async () => {
      providerRepository.getOne.mockResolvedValue({
        save: vi.fn(),
      });

      aiVerificationService.verifyIdentity.mockResolvedValue({
        success: true,
        decision: null,
        message: 'Invalid decision',
      });

      await expect(
        userService.uploadIdentityImages(userId, files),
      ).rejects.toThrow(BadRequestException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });
  });

  // ============================================
  // UPDATE PROFILE IMAGE
  // ============================================

  describe('updateProfileImage', () => {
    const userId = 'user-id';

    const file = {
      originalname: 'profile.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('profile-image'),
    } as Express.Multer.File;

    it('should update profile image successfully', async () => {
      const user = {
        profileImageKey: null as string | null,
        save: vi.fn().mockResolvedValue(undefined),
      };

      const uploadedImage = {
        public_id: 'profile/profile-123',
        secure_url: 'https://cloudinary.com/profile.jpg',
      };

      userRepository.getOne.mockResolvedValue(user);
      cloudinaryService.uploadImage.mockResolvedValue(uploadedImage);

      const result = await userService.updateProfileImage(userId, file);

      expect(cloudinaryService.uploadImage).toHaveBeenCalledWith(
        file,
        'el-hirfawy/profile-images',
      );

      expect(user.profileImageKey).toBe(uploadedImage.public_id);
      expect(user.save).toHaveBeenCalled();

      expect(cloudinaryService.deleteImage).not.toHaveBeenCalled();

      expect(result).toEqual({
        message: 'Profile image updated successfully',
        data: {
          profileImage: uploadedImage.secure_url,
        },
      });
    });

    it('should delete old profile image when it exists', async () => {
      const user = {
        profileImageKey: 'old-profile-image',
        save: vi.fn().mockResolvedValue(undefined),
      };

      const uploadedImage = {
        public_id: 'new-profile-image',
        secure_url: 'https://cloudinary.com/new-profile.jpg',
      };

      userRepository.getOne.mockResolvedValue(user);
      cloudinaryService.uploadImage.mockResolvedValue(uploadedImage);
      cloudinaryService.deleteImage.mockResolvedValue({
        result: 'ok',
      });

      await userService.updateProfileImage(userId, file);

      expect(cloudinaryService.deleteImage).toHaveBeenCalledWith(
        'old-profile-image',
      );

      expect(user.profileImageKey).toBe('new-profile-image');
      expect(user.save).toHaveBeenCalled();
    });

    it('should throw BadRequestException when profile image is missing', async () => {
      await expect(
        userService.updateProfileImage(userId, undefined as any),
      ).rejects.toThrow(BadRequestException);

      expect(userRepository.getOne).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException when user does not exist', async () => {
      userRepository.getOne.mockResolvedValue(null);

      await expect(
        userService.updateProfileImage(userId, file),
      ).rejects.toThrow(NotFoundException);

      expect(cloudinaryService.uploadImage).not.toHaveBeenCalled();
    });
  });

  // ============================================
  // GET PROFILE IMAGE
  // ============================================

  describe('getProfileImage', () => {
    const userId = 'user-id';

    it('should retrieve profile image successfully', async () => {
      userRepository.getOne.mockResolvedValue({
        profileImageKey: 'profile/profile-123',
      });

      const cloudinaryUrl = vi
        .spyOn(cloudinary, 'url')
        .mockReturnValue('https://cloudinary.com/profile.jpg');

      const result = await userService.getProfileImage(userId);

      expect(userRepository.getOne).toHaveBeenCalledWith({
        _id: userId,
      });

      expect(cloudinaryUrl).toHaveBeenCalledWith('profile/profile-123', {
        secure: true,
      });

      expect(result).toEqual({
        message: 'Profile image retrieved successfully',
        profileImageUrl: 'https://cloudinary.com/profile.jpg',
      });

      cloudinaryUrl.mockRestore();
    });

    it('should return null when user has no profile image', async () => {
      userRepository.getOne.mockResolvedValue({
        profileImageKey: null,
      });

      const result = await userService.getProfileImage(userId);

      expect(result).toEqual({
        message: 'Profile image not found',
        profileImageUrl: null,
      });
    });

    it('should throw NotFoundException when user does not exist', async () => {
      userRepository.getOne.mockResolvedValue(null);

      await expect(userService.getProfileImage(userId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ============================================
  // REMOVE
  // ============================================

  describe('remove', () => {
    it('should return remove message', () => {
      expect(userService.remove(1)).toBe('This action removes a #1 user');
    });
  });
});
