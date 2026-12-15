import {
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  Auth,
  AuthGuard,
  RolesGuard,
  User,
  UserRole,
} from '../../common/index.js';
import { BookingService } from './booking.service.js';
import { multerCloudConfig } from '../../common/helpers/multer-cloud.helper.js';

@Controller('bookings')
@UseGuards(AuthGuard, RolesGuard)
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  // Provider starts the service.
  @Patch(':id/start')
  @Auth(UserRole.PROVIDER)
  async startBooking(@Param('id') bookingId: string, @User() user: any) {
    return this.bookingService.startBooking(bookingId, user._id.toString());
  }

  // Customer or Provider confirms completion.
  @Patch(':id/confirm-completion')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER)
  async confirmCompletion(@Param('id') bookingId: string, @User() user: any) {
    return this.bookingService.confirmCompletion(
      bookingId,
      user._id.toString(),
    );
  }

  // Get bookings belonging to the authenticated user.
  @Get('my-bookings')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER)
  async getMyBookings(@User() user: any) {
    return this.bookingService.findByUserRole(user._id.toString(), user.role);
  }

  // Get one booking after checking ownership.
  @Get(':id')
  @Auth(UserRole.CUSTOMER, UserRole.PROVIDER)
  async getBooking(@Param('id') bookingId: string, @User() user: any) {
    return this.bookingService.findBookingByUser(
      bookingId,
      user._id.toString(),
      user.role,
    );
  }

  // Upload provider before images
  @Post(':id/provider-before-images')
  @Auth(UserRole.PROVIDER)
  @UseInterceptors(FileInterceptor('file', multerCloudConfig))
  async uploadBeforeImage(
    @Param('id') bookingId: string,
    @User() user: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.bookingService.uploadBeforeImage(
      bookingId,
      user._id.toString(),
      file,
    );
  }

  // Upload provider after images
  @Post(':id/provider-after-images')
  @Auth(UserRole.PROVIDER)
  @UseInterceptors(FileInterceptor('file', multerCloudConfig))
  async uploadAfterImage(
    @Param('id') bookingId: string,
    @User() user: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.bookingService.uploadAfterImage(
      bookingId,
      user._id.toString(),
      file,
    );
  }
}
