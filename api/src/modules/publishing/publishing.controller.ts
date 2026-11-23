import {
  Controller,
  Post,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Inject,
  forwardRef,
  Body,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class MarkSharedDto {
  @ApiPropertyOptional({ description: 'Link to the post on Facebook (optional)', example: 'https://www.facebook.com/…' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  postUrl?: string;
}
import { PublishingService } from './publishing.service';
import { PostsService } from '../posts/posts.service';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';

@ApiTags('Publishing Engine')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('publishing')
export class PublishingController {
  constructor(
    private readonly publishingService: PublishingService,
    @Inject(forwardRef(() => PostsService))
    private readonly postsService: PostsService,
  ) {}

  /**
   * Publish a post immediately across all target networks
   */
  @Post('posts/:id/publish-now')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Immediately publish a post across all target networks' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Publishing process completed' })
  async publishNow(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ) {
    // Throws 404/403 unless the post exists in a workspace the user belongs to.
    await this.postsService.findOne(id, userId);
    return this.publishingService.publishPost(id);
  }

  /**
   * Retry publishing a specific failed target on a post
   */
  @Post('posts/:id/retry-target/:accountId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry publishing a specific failed target on a post' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Target retry completed' })
  async retryTarget(
    @Param('id') postId: string,
    @Param('accountId') accountId: string,
    @CurrentUser('userId') userId: string,
  ) {
    await this.postsService.findOne(postId, userId);
    return this.publishingService.retryTarget(postId, accountId, userId);
  }

  /**
   * Assisted publishing: mark a target the user shared through the platform's own dialog.
   */
  @Post('posts/:id/targets/:accountId/mark-shared')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark an awaiting-share target (e.g. Facebook personal account) as shared by the user' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Target marked as shared' })
  async markShared(
    @Param('id') postId: string,
    @Param('accountId') accountId: string,
    @CurrentUser('userId') userId: string,
    @Body() body: MarkSharedDto,
  ) {
    await this.postsService.findOne(postId, userId);
    return this.publishingService.markTargetShared(postId, accountId, body?.postUrl);
  }
}
