import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Query,
  Body,
  UseInterceptors,
  UploadedFile,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes, ApiQuery } from '@nestjs/swagger';
import { UploadsService, UPLOAD_LIMITS } from './uploads.service';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { UploadSlotsInterceptor } from './upload-slots.interceptor';
import { GalleryQueryDto } from './gallery-query.dto';

@ApiTags('Media & Uploads')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  /** Uploads one file to the storage chosen for this server (MEDIA_STORAGE). The app uses this one. */
  @Post()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseInterceptors(UploadSlotsInterceptor, FileInterceptor('file', { limits: { ...UPLOAD_LIMITS, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a file to the media library' })
  upload(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('userId') userId: string,
    @Body('workspaceId') workspaceId: string,
    @Body('folder') folder?: string,
  ) {
    return this.uploadsService.uploadFile(file, workspaceId, userId, undefined, folder);
  }

  /**
   * Retrieve workspace media gallery
   */
  @Get('gallery')
  @ApiOperation({ summary: 'Get workspace media gallery with filters and pagination' })
  @ApiQuery({ name: 'workspaceId', required: true })
  @ApiQuery({ name: 'accountId', required: false })
  @ApiQuery({ name: 'resourceType', required: false, enum: ['all', 'image', 'video', 'raw'] })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getGallery(
    @CurrentUser('userId') userId: string,
    @Query() query: GalleryQueryDto,
  ) {
    return this.uploadsService.findAll(query.workspaceId, userId, query);
  }

  @Get('summary')
  summary(@CurrentUser('userId') userId: string, @Query() query: GalleryQueryDto) {
    return this.uploadsService.summary(query.workspaceId, userId, query.accountId, query.platform);
  }

  /**
   * Delete media asset
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a media asset' })
  deleteMedia(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.uploadsService.deleteMedia(id, userId);
  }
}
