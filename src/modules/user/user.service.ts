import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { Types } from 'mongoose';
import {
  CloudinaryService,
  UserRole,
  validateImage,
  VerificationStatus,
} from '../../common/index.js';
import { ProviderRepository, UserRepository } from '../../models/index.js';
import { AiVerificationService } from '../ai/ai.service.js';
import { CompleteProfileDto } from './dto/complete-profile.dto.js';
import { EditProfileDto } from './dto/edit-profile.dto.js';
import { UpdateAddressLocationDto } from './dto/update-address-location.dto.ts.js';

@Injectable()
export class UserService {
  constructor(
    private readonly providerRepository: ProviderRepository,
    private readonly userRepository: UserRepository,
    private readonly cloudinaryService: CloudinaryService,
    private readonly aiVerificationService: AiVerificationService,
  ) {}

  async completeProfile(userId: string, body: CompleteProfileDto) {
    const provider = await this.providerRepository.getOne({
      _id: userId,
    });

    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    provider.service = body.service;
    provider.experience = body.experience;
    provider.bio = body.bio;

    // Update address without losing existing fields
    provider.address = {
      district: body.address.district,
      street: body.address.street ?? provider.address?.street ?? null,
      apartment: body.address.apartment ?? provider.address?.apartment ?? null,
      floor: body.address.floor ?? provider.address?.floor ?? null,
    };

    // Update location only if provided
    if (body.location) {
      provider.location = {
        type: 'Point',
        coordinates: [body.location.longitude, body.location.latitude],
      };
    }

    await provider.save();

    return {
      message: 'Profile completed successfully',
      data: {
        service: provider.service,
        experience: provider.experience,
        bio: provider.bio,
        address: provider.address,
        location: provider.location,
      },
    };
  }

  async updateAddressLocation(userId: string, body: UpdateAddressLocationDto) {
    const user = await this.userRepository.getOne({
      _id: userId,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // At least one field must be provided
    if (!body.address && !body.location) {
      throw new BadRequestException('Address or location must be provided');
    }

    // Customer must provide the full address and location
    if (user.role === UserRole.CUSTOMER) {
      if (
        !body.address?.district ||
        !body.address?.street ||
        !body.address?.apartment ||
        !body.address?.floor
      ) {
        throw new BadRequestException(
          'District, street, apartment and floor are required for customers',
        );
      }

      if (!body.location) {
        throw new BadRequestException('Location is required for customers');
      }

      user.address = {
        district: body.address.district,
        street: body.address.street,
        apartment: body.address.apartment,
        floor: body.address.floor,
      };

      user.location = {
        type: 'Point',
        coordinates: [body.location.longitude, body.location.latitude],
      };
    }

    // Provider can update address and location optionally
    else if (user.role === UserRole.PROVIDER) {
      if (body.address) {
        const currentAddress = user.address;

        // District is required when creating a new address
        if (!currentAddress?.district && !body.address.district) {
          throw new BadRequestException('District is required for providers');
        }

        user.address = {
          district: body.address.district ?? currentAddress?.district!,
          street: body.address.street ?? currentAddress?.street ?? null,
          apartment:
            body.address.apartment ?? currentAddress?.apartment ?? null,
          floor: body.address.floor ?? currentAddress?.floor ?? null,
        };
      }

      if (body.location) {
        user.location = {
          type: 'Point',
          coordinates: [body.location.longitude, body.location.latitude],
        };
      }
    } else {
      throw new BadRequestException('Unsupported user role');
    }

    await user.save();

    return {
      message: 'Address and location updated successfully',
      data: {
        address: user.address,
        location: user.location,
      },
    };
  }

  async editProfile(userId: string, body: EditProfileDto) {
    const user = await this.userRepository.getOne({
      _id: userId,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Make sure at least one field was provided
    if (Object.keys(body).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    // Provider-only fields
    const hasProviderFields =
      body.bio !== undefined ||
      body.experience !== undefined ||
      body.address !== undefined;

    if (user.role !== UserRole.PROVIDER && hasProviderFields) {
      throw new BadRequestException(
        'Only providers can update bio, experience and base city',
      );
    }

    // Check phone uniqueness if phone is being changed
    if (body.phone !== undefined && body.phone !== user.phone) {
      const existingUser = await this.userRepository.getOne({
        phone: body.phone,
        _id: { $ne: userId },
      });

      if (existingUser) {
        throw new ConflictException('Phone number is already in use');
      }
    }

    // Provider update
    if (user.role === UserRole.PROVIDER) {
      const provider = await this.providerRepository.getOne({
        _id: userId,
      });

      if (!provider) {
        throw new NotFoundException('Provider profile not found');
      }

      // Common fields
      if (body.firstName !== undefined) {
        provider.firstName = body.firstName;
      }

      if (body.lastName !== undefined) {
        provider.lastName = body.lastName;
      }

      if (body.phone !== undefined) {
        provider.phone = body.phone;
      }

      // Provider-only fields
      if (body.bio !== undefined) {
        provider.bio = body.bio;
      }

      if (body.experience !== undefined) {
        provider.experience = body.experience;
      }

      // Update district without losing the rest of the address
      if (body.address?.district !== undefined) {
        provider.address = {
          district: body.address.district,
          street: provider.address?.street ?? null,
          apartment: provider.address?.apartment ?? null,
          floor: provider.address?.floor ?? null,
        };
      }

      await provider.save();

      return {
        message: 'Profile updated successfully',
        data: {
          firstName: provider.firstName,
          lastName: provider.lastName,
          phone: provider.phone,
          bio: provider.bio,
          experience: provider.experience,
          address: provider.address,
        },
      };
    }

    // Customer and other user roles: common fields only
    if (body.firstName !== undefined) {
      user.firstName = body.firstName;
    }

    if (body.lastName !== undefined) {
      user.lastName = body.lastName;
    }

    if (body.phone !== undefined) {
      user.phone = body.phone;
    }

    await user.save();

    return {
      message: 'Profile updated successfully',
      data: {
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
      },
    };
  }

  async getAllUsers() {
    const users = await this.userRepository.getAllUsers();

    return {
      message: 'Users retrieved successfully',
      count: users.length,
      data: users,
    };
  }

  async getUserById(userId: string) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }

    const user = await this.userRepository.getOne(
      { _id: userId },
      {
        password: 0,
        otp: 0,
        otpExpiry: 0,
        refreshToken: 0,
      },
    );

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return {
      message: 'User retrieved successfully',
      data: user,
    };
  }

  remove(id: number) {
    return `This action removes a #${id} user`;
  }

  async uploadIdentityImages(
    userId: string,
    files: {
      idCardImage?: Express.Multer.File[];
      selfieImage?: Express.Multer.File[];
    },
  ) {
    if (!files.idCardImage?.[0] || !files.selfieImage?.[0]) {
      throw new BadRequestException(
        'Both ID card image and selfie image are required',
      );
    }

    const provider = await this.providerRepository.getOne({
      _id: userId,
    });

    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    await Promise.all([
      validateImage(files.idCardImage[0]),
      validateImage(files.selfieImage[0]),
    ]);

    const aiResponse = await this.aiVerificationService.verifyIdentity(
      files.idCardImage[0],
      files.selfieImage[0],
    );

    if (!aiResponse.success || typeof aiResponse.decision !== 'string') {
      throw new BadRequestException('AI identity verification failed');
    }

    const aiResult = aiResponse.decision.trim().toLowerCase();

    let verificationStatus: VerificationStatus;

    switch (aiResult) {
      case 'match':
        verificationStatus = VerificationStatus.APPROVED;
        break;

      case 'not_match':
        verificationStatus = VerificationStatus.REJECTED;
        break;

      default:
        throw new BadRequestException('Invalid AI verification decision');
    }

    const [idCard, selfie] = await Promise.all([
      this.cloudinaryService.uploadImage(
        files.idCardImage[0],
        'el-hirfawy/identity/id-cards',
      ),
      this.cloudinaryService.uploadImage(
        files.selfieImage[0],
        'el-hirfawy/identity/selfies',
      ),
    ]);

    provider.idCardImageKey = idCard.public_id;
    provider.selfieImageKey = selfie.public_id;
    provider.aiResult = aiResult;
    provider.verificationStatus = verificationStatus;

    // AI verification does not require admin approval.
    provider.verifiedBy = undefined;

    if (verificationStatus === VerificationStatus.APPROVED) {
      provider.verifiedAt = new Date();
      provider.rejectionReason = undefined;
    } else {
      provider.verifiedAt = undefined;
      provider.rejectionReason =
        aiResponse.message?.trim() || 'Identity verification failed';
    }

    await provider.save();

    return {
      message: 'Identity verification completed',
      data: {
        verificationStatus: provider.verificationStatus,
        aiResult: provider.aiResult,
        aiMessage: aiResponse.message,
      },
    };
  }

  async updateProfileImage(userId: string, file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Profile image is required');

    const user = await this.userRepository.getOne({
      _id: userId,
    });

    if (!user) throw new NotFoundException('User not found');

    const uploadedImage = await this.cloudinaryService.uploadImage(
      file,
      'el-hirfawy/profile-images',
    );

    // Delete old profile image if it exists
    if (user.profileImageKey)
      await this.cloudinaryService.deleteImage(user.profileImageKey);

    user.profileImageKey = uploadedImage.public_id;
    await user.save();

    return {
      message: 'Profile image updated successfully',
      data: {
        profileImage: uploadedImage.secure_url,
      },
    };
  }

  async getProfileImage(userId: string) {
    const user = await this.userRepository.getOne({
      _id: userId,
    });

    if (!user) throw new NotFoundException('User not found');
    if (!user.profileImageKey) {
      return {
        message: 'Profile image not found',
        profileImageUrl: null,
      };
    }

    const profileImageUrl = cloudinary.url(user.profileImageKey, {
      secure: true,
    });

    return {
      message: 'Profile image retrieved successfully',
      profileImageUrl,
    };
  }
}
