import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { InboxService } from './inbox.service';
import { ListConversationsDto, ListMessagesDto, SendMessageDto, SyncInboxDto, TypingDto } from './dto';

@ApiTags('Inbox')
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

  @Get('messages/:id/attachments/:index')
  @ApiOperation({ summary: 'Download a file received on WhatsApp' })
  async openAttachment(@CurrentUser('userId') userId: string, @Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Res() res: Response) {
    const file = await this.inboxService.openAttachment(userId, id, index);
    res.setHeader('Content-Type', file.mimeType);
    if (file.size) res.setHeader('Content-Length', file.size);
    // The sender chose this content: never let a browser run it as a page of ours.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name || 'file')}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    await pipeline(Readable.fromWeb(file.body as any), res).catch(() => res.destroy());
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
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Import recent Messenger conversations from Facebook' })
  sync(@CurrentUser('userId') userId: string, @Param('accountId') accountId: string, @Body() dto: SyncInboxDto) {
    return this.inboxService.syncFacebookConversations(userId, accountId, dto);
  }
}
