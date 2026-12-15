import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Types } from 'mongoose';
import {
  Auth,
  multerCloudConfig,
  MulterExceptionFilter,
  User,
  UserRole,
} from '../../common/index.js';
import { ApprovePortfolioDto } from './dto/approve-portfolio.dto.js';
import { CleanupJobsQueryDto } from './dto/cleanup-job-query.dto.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { DeletePhotoQueryDto } from './dto/delete-photo-query.dto.js';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import { PortfolioQueryDto } from './dto/portfolio-query.dto.js';
import { RejectPortfolioDto } from './dto/reject-portfolio.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { ProviderPortfolioService } from './provider-portfolio.service.js';

const ok = <T>(message: string, data: T) => ({
  success: true,
  message,
  data,
});

// Route order matters: static segments (me, admin, provider) are declared
// before the dynamic ":id" routes.
@Controller('provider-portfolios')
export class ProviderPortfolioController {
  constructor(private readonly service: ProviderPortfolioService) {}

  // =====================================================================
  // Provider
  // =====================================================================

  @Get('me')
  @Auth(UserRole.PROVIDER)
  async getMyPortfolio(@User('_id') providerId: Types.ObjectId) {
    const data = await this.service.getMyPortfolio(providerId.toString());
    return ok('Portfolio retrieved successfully', data);
  }

  @Get('me/projects')
  @Auth(UserRole.PROVIDER)
  async getMyProjects(
    @User('_id') providerId: Types.ObjectId,
    @Query() query: PaginationQueryDto,
  ) {
    const data = await this.service.getMyProjects(
      providerId.toString(),
      query,
    );
    return ok('Projects retrieved successfully', data);
  }

  @Post('me/projects')
  @Auth(UserRole.PROVIDER)
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(FilesInterceptor('photos', 2, multerCloudConfig))
  async createProject(
    @User('_id') providerId: Types.ObjectId,
    @Body() dto: CreateProjectDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    const data = await this.service.createProject(
      providerId.toString(),
      dto,
      files,
    );
    return ok('Project created successfully', data);
  }

  @Patch('me/projects/:projectId')
  @Auth(UserRole.PROVIDER)
  async updateProject(
    @User('_id') providerId: Types.ObjectId,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    const data = await this.service.updateProject(
      providerId.toString(),
      projectId,
      dto,
    );
    return ok('Project updated successfully', data);
  }

  @Delete('me/projects/:projectId')
  @Auth(UserRole.PROVIDER)
  async deleteProject(
    @User('_id') providerId: Types.ObjectId,
    @Param('projectId') projectId: string,
  ) {
    await this.service.deleteProject(providerId.toString(), projectId);
    return ok('Project deleted successfully', null);
  }

  @Post('me/projects/:projectId/photos')
  @Auth(UserRole.PROVIDER)
  @UseFilters(MulterExceptionFilter)
  @UseInterceptors(FilesInterceptor('photos', 2, multerCloudConfig))
  async addPhotos(
    @User('_id') providerId: Types.ObjectId,
    @Param('projectId') projectId: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ) {
    const data = await this.service.addPhotos(
      providerId.toString(),
      projectId,
      files,
    );
    return ok('Photos added successfully', data);
  }

  @Delete('me/projects/:projectId/photos')
  @Auth(UserRole.PROVIDER)
  async removePhoto(
    @User('_id') providerId: Types.ObjectId,
    @Param('projectId') projectId: string,
    @Query() query: DeletePhotoQueryDto,
  ) {
    const data = await this.service.removePhoto(
      providerId.toString(),
      projectId,
      query.publicId,
    );
    return ok('Photo deleted successfully', data);
  }

  @Delete('me')
  @Auth(UserRole.PROVIDER)
  async deleteMyPortfolio(@User('_id') providerId: Types.ObjectId) {
    await this.service.deleteMyPortfolio(providerId.toString());
    return ok('Portfolio deleted successfully', null);
  }

  // =====================================================================
  // Admin (cleanup-jobs routes BEFORE admin/:id)
  // =====================================================================

  @Get('admin')
  @Auth(UserRole.ADMIN)
  async listAsAdmin(@Query() query: PortfolioQueryDto) {
    const data = await this.service.listPortfoliosAsAdmin(query);
    return ok('Portfolios retrieved successfully', data);
  }

  @Get('admin/cleanup-jobs')
  @Auth(UserRole.ADMIN)
  async listCleanupJobs(@Query() query: CleanupJobsQueryDto) {
    const data = await this.service.listCleanupJobs(query);
    return ok('Cleanup jobs retrieved successfully', data);
  }

  @Post('admin/cleanup-jobs/:id/retry')
  @Auth(UserRole.ADMIN)
  async retryCleanupJob(@Param('id') id: string) {
    const data = await this.service.retryCleanupJob(id);
    return ok('Cleanup job queued for retry', data);
  }

  @Get('admin/:id')
  @Auth(UserRole.ADMIN)
  async getAsAdmin(@Param('id') id: string) {
    const data = await this.service.getPortfolioAsAdmin(id);
    return ok('Portfolio retrieved successfully', data);
  }

  @Get('admin/:id/projects')
  @Auth(UserRole.ADMIN)
  async getProjectsAsAdmin(
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
  ) {
    const data = await this.service.getProjectsAsAdmin(id, query);
    return ok('Projects retrieved successfully', data);
  }

  @Patch('admin/:id/approve')
  @Auth(UserRole.ADMIN)
  async approve(
    @Param('id') id: string,
    @Body() dto: ApprovePortfolioDto,
    @User('_id') adminId: Types.ObjectId,
  ) {
    const data = await this.service.approvePortfolio(
      id,
      dto,
      adminId.toString(),
    );
    return ok('Portfolio approved successfully', data);
  }

  @Patch('admin/:id/reject')
  @Auth(UserRole.ADMIN)
  async reject(
    @Param('id') id: string,
    @Body() dto: RejectPortfolioDto,
    @User('_id') adminId: Types.ObjectId,
  ) {
    const data = await this.service.rejectPortfolio(
      id,
      dto,
      adminId.toString(),
    );
    return ok('Portfolio rejected successfully', data);
  }

  @Delete('admin/:id')
  @Auth(UserRole.ADMIN)
  async deleteAsAdmin(@Param('id') id: string) {
    await this.service.deletePortfolioAsAdmin(id);
    return ok('Portfolio deleted successfully', null);
  }

  // =====================================================================
  // Customer
  // =====================================================================

  @Get('provider/:providerId')
  @Auth(UserRole.CUSTOMER)
  async getByProvider(@Param('providerId') providerId: string) {
    const data = await this.service.getVisiblePortfolioByProvider(providerId);
    return ok('Portfolio retrieved successfully', data);
  }

  @Get('provider/:providerId/projects')
  @Auth(UserRole.CUSTOMER)
  async getProjectsByProvider(
    @Param('providerId') providerId: string,
    @Query() query: PaginationQueryDto,
  ) {
    const data = await this.service.getVisibleProjectsByProvider(
      providerId,
      query,
    );
    return ok('Projects retrieved successfully', data);
  }

  @Get()
  @Auth(UserRole.CUSTOMER)
  async listVisible(@Query() query: PaginationQueryDto) {
    const data = await this.service.listVisiblePortfolios(query);
    return ok('Portfolios retrieved successfully', data);
  }

  @Get(':id')
  @Auth(UserRole.CUSTOMER)
  async getVisibleById(@Param('id') id: string) {
    const data = await this.service.getVisiblePortfolioById(id);
    return ok('Portfolio retrieved successfully', data);
  }

  @Get(':id/projects')
  @Auth(UserRole.CUSTOMER)
  async getVisibleProjects(
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
  ) {
    const data = await this.service.getVisibleProjectsById(id, query);
    return ok('Projects retrieved successfully', data);
  }
}