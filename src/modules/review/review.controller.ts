import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Auth, User, UserRole } from '../../common/index.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { GetReviewsDto, PaginationQueryDto } from './dto/get-review.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { ReviewService } from './review.service.js';

interface AuthenticatedUser {
  _id: { toString(): string };
  role: UserRole;
}

@Controller('review')
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  // Customer only. The customer id comes from the JWT, never from the body.
  @Post()
  @Auth(UserRole.CUSTOMER)
  async create(@User() user: AuthenticatedUser, @Body() body: CreateReviewDto) {
    return this.reviewService.create(user._id.toString(), body);
  }

  // Static routes are declared before ':id'.
  @Get('my')
  @Auth(UserRole.CUSTOMER)
  async getMine(
    @User() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.reviewService.getMyReviews(user._id.toString(), query);
  }

  @Get('provider/:providerId')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER, UserRole.ADMIN)
  async getProviderReviews(
    @Param('providerId') providerId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.reviewService.getProviderReviews(providerId, query);
  }

  @Get('provider/:providerId/stats')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER, UserRole.ADMIN)
  async getProviderStats(@Param('providerId') providerId: string) {
    return this.reviewService.getProviderStats(providerId);
  }

  @Get()
  @Auth(UserRole.ADMIN)
  async getAll(@Query() query: GetReviewsDto) {
    return this.reviewService.getAll(query);
  }

  @Patch(':id')
  @Auth(UserRole.CUSTOMER, UserRole.ADMIN)
  async update(
    @Param('id') id: string,
    @User() user: AuthenticatedUser,
    @Body() body: UpdateReviewDto,
  ) {
    return this.reviewService.update(
      id,
      { id: user._id.toString(), role: user.role },
      body,
    );
  }

  @Delete(':id')
  @Auth(UserRole.CUSTOMER, UserRole.ADMIN)
  async remove(@Param('id') id: string, @User() user: AuthenticatedUser) {
    return this.reviewService.remove(id, {
      id: user._id.toString(),
      role: user.role,
    });
  }
}