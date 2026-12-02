import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { CreateNotificationDto } from './dto';
import { ListNotificationsDto } from './dto/list-notifications.dto';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { NotificationEventsService } from './notification-events.service';

@ApiTags('Notifications & Alerts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly notificationEvents: NotificationEventsService,
  ) {}

  @Get('events')
  @ApiOperation({ summary: 'Stream notification changes for the authenticated recipient' })
  events(@CurrentUser('userId') userId: string, @CurrentUser('exp') expiresAt: number | undefined, @Res() response: Response) {
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    const write = (frame: string) => {
      if (!response.destroyed && !response.writableEnded && !response.write(frame)) response.end();
    };
    const send = (event: object) => write(`data: ${JSON.stringify(event)}\n\n`);
    let unsubscribe = () => {};
    const heartbeat = setInterval(() => write(': heartbeat\n\n'), 15000);
    // Revalidate authorization regularly, and never keep a stream beyond its JWT expiry.
    const lifetime = Math.max(0, Math.min(60000, expiresAt ? expiresAt * 1000 - Date.now() : 60000));
    const expiry = setTimeout(() => { send({ type: 'reconnect' }); response.end(); }, lifetime);
    response.once('close', () => {
      clearInterval(heartbeat);
      clearTimeout(expiry);
      unsubscribe();
    });
    write(': connected\n\n');
    unsubscribe = this.notificationEvents.subscribe(userId, event => {
      send(event);
      if (event.type === 'retry') response.end();
    });
    if (response.destroyed || response.writableEnded) unsubscribe();
  }

  /**
   * Get paginated notifications for current user
   */
  @Get()
  @ApiOperation({ summary: 'Get current user notifications' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'unreadOnly', required: false, type: Boolean })
  getUserNotifications(
    @CurrentUser('userId') userId: string,
    @Query() query: ListNotificationsDto,
  ) {
    return this.notificationsService.getUserNotifications(
      userId,
      query.page,
      query.limit,
      query.unreadOnly === true,
      query.platform,
      query.category,
    );
  }

  /**
   * Get unread notifications counter for header bell
   */
  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread notification count for notification bell' })
  getUnreadCount(@CurrentUser('userId') userId: string) {
    return this.notificationsService.getUnreadCount(userId);
  }

  /**
   * Mark all notifications as read
   */
  @Patch('mark-all-read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllAsRead(@CurrentUser('userId') userId: string) {
    return this.notificationsService.markAllAsRead(userId);
  }

  /**
   * Mark a single notification as read
   */
  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark single notification as read' })
  markAsRead(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.notificationsService.markAsRead(id, userId);
  }

  /**
   * Delete a notification
   */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a notification' })
  deleteNotification(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.notificationsService.deleteNotification(id, userId);
  }

  /**
   * Dispatch a notification (Internal or manual trigger)
   */
  @Post()
  @ApiOperation({ summary: 'Dispatch a new notification' })
  createNotification(@Body() dto: CreateNotificationDto, @CurrentUser('userId') userId: string) {
    return this.notificationsService.sendNotification({ ...dto, userId, workspaceId: undefined });
  }
}
