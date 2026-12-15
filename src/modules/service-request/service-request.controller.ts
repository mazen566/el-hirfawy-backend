
import { Body, Controller, Get, Param, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Auth, User, UserRole } from '../../common/index.js';
import { CreateServiceRequestDto } from './dto/create-service-request.dto.js';
import { ServiceRequestService } from './service-request.service.js';
import { multerCloudConfig } from '../../common/helpers/multer-cloud.helper.js';

@Controller('service-requests')
export class ServiceRequestController {
  constructor(private readonly serviceRequestService: ServiceRequestService) {}

  @Post()
  @Auth(UserRole.CUSTOMER)
  async create(
    @Body() createDto: CreateServiceRequestDto,
    @User('_id') customerId: string,
  ) {
    return this.serviceRequestService.create(createDto, customerId);
  }

  @Get()
  @Auth(UserRole.CUSTOMER)
  async findMyRequests(@User('_id') customerId: string) {
    return this.serviceRequestService.findByCustomer(customerId);
  }

  @Get(':id')
  @Auth()
  async findOne(@Param('id') id: string, @User() user: any) {
    return this.serviceRequestService.findById(id, user._id, user.role);
  }

  // Upload customer images for a service request
  @Post(':id/images')
  @Auth(UserRole.CUSTOMER)
  @UseInterceptors(FilesInterceptor('files', 10, multerCloudConfig))
  async uploadImages(
    @Param('id') requestId: string,
    @User('_id') customerId: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.serviceRequestService.uploadImages(requestId, customerId, files);
  }
}
