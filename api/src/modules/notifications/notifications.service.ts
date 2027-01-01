import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Notification, NotificationDocument } from './schemas/notification.schema';
import { CreateNotificationDto } from './dto';
import { MailService } from '../mail/mail.service';
import { escapeHtml } from '../../common/utils/html.util';
import { User, UserDocument } from '../users/schemas/user.schema';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly mailService: MailService,
  ) {}

  /**
   * Dispatches an in-app notification and optional email alert.
   */
  async sendNotification(dto: CreateNotificationDto): Promise<NotificationDocument> {
    const userObjectId = new Types.ObjectId(dto.userId);
    const workspaceObjectId = dto.workspaceId ? new Types.ObjectId(dto.workspaceId) : undefined;

    const fields = {
      userId: userObjectId,
      workspaceId: workspaceObjectId,
      title: dto.title,
      message: dto.message,
      type: dto.type || 'info',
      category: dto.category || 'system',
      link: dto.link,
      read: false,
      emailSent: false,
      platforms: dto.platforms || [],
      accountIds: (dto.accountIds || []).map((id) => new Types.ObjectId(id)),
      accountName: dto.accountName,
      eventType: dto.eventType,
      eventKey: dto.eventKey,
      occurredAt: dto.occurredAt,
      groupKey: dto.groupKey,
    };

    // Atomic upsert and unique index also cover simultaneous webhook retries.
    if (dto.eventKey) {
      const filter = { userId: userObjectId, eventKey: dto.eventKey };
      try {
        const result = await this.notificationModel.findOneAndUpdate(filter,
          { $setOnInsert: { ...fields, createdAt: new Date(), updatedAt: new Date() } },
          { upsert: true, new: true, timestamps: false, includeResultMetadata: true });
        if (!result.value) throw new Error('Notification could not be stored.');
        if (!result.lastErrorObject?.updatedExisting) this.sendEmailIfRequested(dto, result.value._id.toString());
        return result.value;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const existing = await this.notificationModel.findOne(filter);
        if (existing) return existing;
        throw error;
      }
    }

    const notification = new this.notificationModel(fields);
    const saved = await notification.save();
    this.logger.log(`Created in-app notification [${saved._id}] for user [${dto.userId}]: "${dto.title}"`);

    this.sendEmailIfRequested(dto, saved._id.toString());
    return saved;
  }

  private sendEmailIfRequested(dto: CreateNotificationDto, notificationId: string): void {
    if (dto.sendEmail || dto.type === 'error' || dto.category === 'token_expiry') {
      this.dispatchEmailAlert(dto.userId, dto.title, dto.message).catch((err) => {
        this.logger.warn(`Email alert dispatch failed for notification [${notificationId}]: ${err.message}`);
      });
    }
  }

  /**
   * Creates a notification, or — if an unread one with the same groupKey exists — updates it in place
   * and bumps its counter. Keeps the bell from being flooded by bursts of platform events.
   */
  async sendGroupedNotification(
    dto: CreateNotificationDto & { groupKey: string },
  ): Promise<NotificationDocument> {
    const userObjectId = new Types.ObjectId(dto.userId);

    const updated = await this.notificationModel.findOneAndUpdate(
      { userId: userObjectId, groupKey: dto.groupKey, read: false },
      {
        $set: {
          title: dto.title,
          message: dto.message,
          type: dto.type || 'info',
          category: dto.category || 'system',
          link: dto.link,
          ...(dto.accountIds ? { accountIds: dto.accountIds.map((id) => new Types.ObjectId(id)) } : {}),
          ...(dto.platforms ? { platforms: dto.platforms } : {}),
          ...(dto.accountName ? { accountName: dto.accountName } : {}),
        },
        $inc: { groupCount: 1 },
      },
      { new: true, sort: { createdAt: -1 } },
    );

    if (updated) {
      return updated;
    }

    const notification = new this.notificationModel({
      userId: userObjectId,
      workspaceId: dto.workspaceId ? new Types.ObjectId(dto.workspaceId) : undefined,
      title: dto.title,
      message: dto.message,
      type: dto.type || 'info',
      category: dto.category || 'system',
      link: dto.link,
      read: false,
      emailSent: false,
      groupKey: dto.groupKey,
      groupCount: 1,
      accountIds: (dto.accountIds || []).map((id) => new Types.ObjectId(id)),
      platforms: dto.platforms || [],
      accountName: dto.accountName,
    });
    return notification.save();
  }

  /**
   * Marks every unread notification of a group as read (e.g. when the user opens that conversation).
   */
  async markGroupAsRead(userId: string, groupKey: string): Promise<{ updatedCount: number }> {
    const res = await this.notificationModel.updateMany(
      { userId: new Types.ObjectId(userId), groupKey, read: false },
      { $set: { read: true } },
    );
    return { updatedCount: res.modifiedCount };
  }

  private async dispatchEmailAlert(userId: string, title: string, message: string) {
    const user = await this.userModel.findById(userId).select('email name');
    if (!user || !user.email) return;

    const dashboard = process.env.FRONTEND_URL || 'http://localhost:3000';
    await this.mailService.sendEmail({
      to: user.email,
      subject: `[CreatorStack Alert] ${title}`,
      text: `${title}\n\n${message}\n\nLog in to your dashboard to review: ${dashboard}`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #1e293b; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; rounded: 12px;">
          <h2 style="color: #7c3aed; margin-top: 0;">CreatorStack Alert</h2>
          <h3 style="color: #0f172a;">${escapeHtml(title)}</h3>
          <p style="font-size: 14px; line-height: 1.6; color: #475569;">${escapeHtml(message)}</p>
          <div style="margin-top: 24px;">
            <a href="${escapeHtml(dashboard)}" style="background-color: #7c3aed; color: #ffffff; padding: 10px 20px; text-decoration: none; border-radius: 8px; font-weight: bold; display: inline-block;">Open Dashboard</a>
          </div>
          <p style="font-size: 11px; color: #94a3b8; margin-top: 30px;">You are receiving this automated alert because email notifications are enabled on your account.</p>
        </div>
      `,
    });
  }

  /**
   * Retrieves paginated notifications for the user.
   */
  async getUserNotifications(userId: string, page = 1, limit = 20, unreadOnly = false, platform?: string, category?: string) {
    page = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    limit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : 20;
    const userObjectId = new Types.ObjectId(userId);
    const query: any = { userId: userObjectId, dismissed: { $ne: true } };
    if (platform) query.platforms = platform;
    if (category === 'security') query.category = { $in: ['security', 'token_expiry'] };
    else if (category) query.category = category;

    if (unreadOnly) {
      query.read = false;
    }

    const skip = (page - 1) * limit;

    const [data, total, unreadCount] = await Promise.all([
      this.notificationModel
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments(query),
      this.notificationModel.countDocuments({ userId: userObjectId, read: false, dismissed: { $ne: true } }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        unreadCount,
      },
    };
  }

  /**
   * Get unread notification counter for top header bell icon.
   */
  async getUnreadCount(userId: string): Promise<{ unreadCount: number }> {
    const count = await this.notificationModel.countDocuments({
      userId: new Types.ObjectId(userId),
      read: false,
      dismissed: { $ne: true },
    });
    return { unreadCount: count };
  }

  /**
   * Mark a single notification as read.
   */
  async markAsRead(notificationId: string, userId: string): Promise<NotificationDocument> {
    if (!Types.ObjectId.isValid(notificationId)) throw new BadRequestException('Invalid notification id.');
    const notification = await this.notificationModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(notificationId),
        userId: new Types.ObjectId(userId),
        dismissed: { $ne: true },
      },
      { $set: { read: true } },
      { new: true },
    );

    if (!notification) {
      throw new NotFoundException('Notification not found.');
    }
    return notification;
  }

  /**
   * Mark all notifications as read for the user.
   */
  async markAllAsRead(userId: string): Promise<{ updatedCount: number }> {
    const res = await this.notificationModel.updateMany(
      {
        userId: new Types.ObjectId(userId),
        read: false,
        dismissed: { $ne: true },
      },
      { $set: { read: true } },
    );

    return { updatedCount: res.modifiedCount };
  }

  /**
   * Delete a notification.
   */
  async deleteNotification(notificationId: string, userId: string): Promise<{ success: boolean }> {
    if (!Types.ObjectId.isValid(notificationId)) throw new BadRequestException('Invalid notification id.');
    const res = await this.notificationModel.updateOne({
      _id: new Types.ObjectId(notificationId),
      userId: new Types.ObjectId(userId),
      dismissed: { $ne: true },
    }, { $set: { dismissed: true, read: true } });

    if (res.matchedCount === 0) {
      throw new NotFoundException('Notification not found.');
    }
    return { success: true };
  }
}
