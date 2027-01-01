import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { CommentsService } from './comments.service';
import { CommentIdParam, CommentTargetDto, HideCommentDto, ListCommentPostsDto, ListCommentsDto, ReplyCommentDto } from './dto';

@ApiTags('Comments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('comments')
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get('posts')
  @ApiOperation({ summary: 'List published posts whose comments can be managed' })
  async listPosts(@CurrentUser('userId') userId: string, @Query() dto: ListCommentPostsDto) {
    return { data: await this.comments.listPosts(userId, dto) };
  }

  @Get()
  @ApiOperation({ summary: 'List the comments of one published post' })
  list(@CurrentUser('userId') userId: string, @Query() dto: ListCommentsDto) {
    return this.comments.list(userId, dto, dto.after);
  }

  @Post(':commentId/reply')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Reply to a comment' })
  reply(@CurrentUser('userId') userId: string, @Param() { commentId }: CommentIdParam, @Body() dto: ReplyCommentDto) {
    return this.comments.reply(userId, dto, commentId, dto.text);
  }

  @Patch(':commentId')
  @ApiOperation({ summary: 'Hide or show a comment' })
  setHidden(@CurrentUser('userId') userId: string, @Param() { commentId }: CommentIdParam, @Body() dto: HideCommentDto) {
    return this.comments.setHidden(userId, dto, commentId, dto.hidden);
  }

  @Delete(':commentId')
  @ApiOperation({ summary: 'Delete a comment from the platform' })
  remove(@CurrentUser('userId') userId: string, @Param() { commentId }: CommentIdParam, @Query() dto: CommentTargetDto) {
    return this.comments.remove(userId, dto, commentId);
  }
}
