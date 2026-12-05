import { Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import {
  Auth,
  AuthGuard,
  RolesGuard,
  User,
  UserRole,
} from '../../common/index.js';
import { BookingService } from './booking.service.js';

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
}
