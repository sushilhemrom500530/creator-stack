import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { InboxService } from './inbox.service';
import { ListConversationsDto, ListMessagesDto, SendMessageDto, SyncInboxDto, TypingDto } from './dto';

@ApiTags('Inbox (Messenger)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('inbox')
export class InboxController {
  constructor(private readonly inboxService: InboxService) {}

  @Get('events')
  async events(@CurrentUser('userId') userId: string, @Query('workspaceId') workspaceId: string, @Res() response: Response) {
    const changes = await this.inboxService.watchWorkspace(userId, workspaceId);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    const write = (data: object) => response.write(`data: ${JSON.stringify(data)}\n\n`);
    const subscription = changes.subscribe((event) => write({ type: 'change', ...event }));
    write({ type: 'ready' });
    const heartbeat = setInterval(() => write({ type: 'heartbeat' }), 15000);
    // Reconnecting periodically revalidates JWT and workspace membership.
    const expiry = setTimeout(() => response.end(), 60000);
    response.on('close', () => {
      subscription.unsubscribe();
      clearInterval(heartbeat);
      clearTimeout(expiry);
    });
  }

  @Get('conversations')
  @ApiOperation({ summary: 'List Messenger conversations for the workspace' })
  async listConversations(@CurrentUser('userId') userId: string, @Query() dto: ListConversationsDto) {
    return { data: await this.inboxService.listConversations(userId, dto) };
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Total unread Messenger messages for the workspace' })
  @ApiQuery({ name: 'workspaceId', required: true })
  getUnreadCount(@CurrentUser('userId') userId: string, @Query('workspaceId') workspaceId: string) {
    return this.inboxService.getUnreadCount(userId, workspaceId);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Get messages of a conversation (oldest first, paginated backwards)' })
  async getMessages(
    @CurrentUser('userId') userId: string,
    @Param('id') conversationId: string,
    @Query() dto: ListMessagesDto,
  ) {
    return { data: await this.inboxService.getMessages(userId, conversationId, dto) };
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'Reply to a Messenger conversation from the Page' })
  sendMessage(
    @CurrentUser('userId') userId: string,
    @Param('id') conversationId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.inboxService.sendReply(userId, conversationId, dto);
  }

  @Post('conversations/:id/typing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Show or hide the typing indicator in Messenger' })
  setTyping(@CurrentUser('userId') userId: string, @Param('id') conversationId: string, @Body() dto: TypingDto) {
    return this.inboxService.setTyping(userId, conversationId, dto.typing);
  }

  @Patch('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a conversation as read' })
  markAsRead(@CurrentUser('userId') userId: string, @Param('id') conversationId: string) {
    return this.inboxService.markAsRead(userId, conversationId);
  }

  @Post('accounts/:accountId/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Import recent Messenger conversations from Facebook' })
  sync(@CurrentUser('userId') userId: string, @Param('accountId') accountId: string, @Body() dto: SyncInboxDto) {
    return this.inboxService.syncFacebookConversations(userId, accountId, dto);
  }
}
