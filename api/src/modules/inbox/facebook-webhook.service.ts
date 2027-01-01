import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  SocialAccount,
  SocialAccountDocument,
  SocialPlatform,
} from '../social-accounts/schemas/social-account.schema';
import { Post, PostDocument } from '../posts/schemas/post.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { InboxService } from './inbox.service';
import { verifyMetaSignature } from './utils/meta-signature.util';
import {
  FeedChangeValue,
  InstagramCommentValue,
  PageWebhookEntry,
  PageWebhookPayload,
  WebhookProcessingSummary,
} from './facebook-webhook.types';

/** Opens the post's comments in the inbox. */
const commentsLink = (postId: unknown, accountId: unknown) => `/user/inbox?view=comments&post=${postId}&account=${accountId}`;

@Injectable()
export class FacebookWebhookService {
  private readonly logger = new Logger(FacebookWebhookService.name);

  constructor(
    @InjectModel(SocialAccount.name) private readonly socialAccountModel: Model<SocialAccountDocument>,
    @InjectModel(Post.name) private readonly postModel: Model<PostDocument>,
    private readonly inboxService: InboxService,
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Validates that a webhook POST really comes from Meta for our app.
   */
  isValidSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
    const appSecret = this.configService.get<string>('social.meta.appSecret');
    if (!appSecret) {
      this.logger.error('META_APP_SECRET is not configured: rejecting Facebook webhook (cannot verify signature).');
      return false;
    }
    return verifyMetaSignature(rawBody, signatureHeader, appSecret);
  }

  /**
   * Processes a verified Page webhook payload. Each entry/event is isolated so one bad
   * event never prevents the rest of the batch from being stored.
   */
  async handlePayload(payload: PageWebhookPayload): Promise<WebhookProcessingSummary> {
    const summary: WebhookProcessingSummary = {
      entries: 0,
      messagesStored: 0,
      duplicates: 0,
      feedNotifications: 0,
      skipped: 0,
      failures: 0,
    };

    if (!payload || !['page', 'instagram'].includes(payload.object) || !Array.isArray(payload.entry)) {
      this.logger.debug(`Ignoring webhook payload for object '${payload?.object}'.`);
      return summary;
    }

    for (const entry of payload.entry) {
      summary.entries++;
      try {
        await this.handleEntry(entry, summary, payload.object === 'instagram' ? SocialPlatform.INSTAGRAM : SocialPlatform.FACEBOOK);
      } catch (error: any) {
        summary.failures++;
        this.logger.error(`Failed to process webhook entry for Page ${entry?.id}: ${error.message}`, error.stack);
      }
    }

    return summary;
  }

  private async handleEntry(entry: PageWebhookEntry, summary: WebhookProcessingSummary, platform: SocialPlatform): Promise<void> {
    // The same Page can be connected in several workspaces; every one of them should get the event.
    const accounts = await this.socialAccountModel.find({
      platform,
      platformAccountId: entry.id,
      isDeleted: false,
    });

    if (accounts.length === 0) {
      this.logger.warn(`Received webhook for ${platform} account ${entry.id}, but it is not connected to any workspace.`);
      summary.skipped++;
      return;
    }

    for (const event of entry.messaging || []) {
      for (const account of accounts) {
        try {
          const result = await this.inboxService.ingestMessengerEvent(account, event);
          if (result.stored) summary.messagesStored++;
          else if (result.duplicate) summary.duplicates++;
          else summary.skipped++;
        } catch (error: any) {
          summary.failures++;
          this.logger.error(`Failed to store Messenger event for Page ${entry.id}: ${error.message}`);
        }
      }
    }

    for (const change of entry.changes || []) {
      const instagram = platform === SocialPlatform.INSTAGRAM;
      if (change.field !== (instagram ? 'comments' : 'feed') || !change.value) {
        summary.skipped++;
        continue;
      }
      for (const account of accounts) {
        try {
          const notified = instagram
            ? await this.handleInstagramComment(account, change.value as InstagramCommentValue)
            : await this.handleFeedChange(account, change.value as FeedChangeValue, entry.time);
          if (notified) summary.feedNotifications++;
          else summary.skipped++;
        } catch (error: any) {
          summary.failures++;
          this.logger.error(`Failed to handle feed change for Page ${entry.id}: ${error.message}`);
        }
      }
    }
  }

  /** Alerts the team about a comment on an Instagram post published from CreatorStack. */
  private async handleInstagramComment(account: SocialAccountDocument, value: InstagramCommentValue): Promise<boolean> {
    const commentId = value.comment_id || value.id;
    if (!commentId || !value.media?.id || value.from?.id === account.platformAccountId) return false;
    const post = await this.postModel
      .findOne({ targets: { $elemMatch: { externalPostId: value.media.id, accountId: account._id } }, workspaceId: account.workspaceId, isDeleted: false })
      .select('_id')
      .lean();
    if (!post) return false;
    const who = value.from?.username ? `@${value.from.username}` : 'Someone';
    await this.notificationsService.sendNotification({
      userId: account.userId.toString(),
      workspaceId: account.workspaceId.toString(),
      platforms: ['instagram'],
      accountName: account.accountName,
      accountIds: [account._id.toString()],
      eventType: 'comment',
      eventKey: `instagram-comment:${account._id}:${commentId}`,
      title: `${who} commented on your Instagram post`,
      message: value.text || `${who} commented on ${account.accountName}.`,
      type: 'info',
      category: 'engagement',
      link: commentsLink(post._id, account._id),
    });
    return true;
  }

  /**
   * Turns Page feed activity into individual, retry-safe in-app notifications.
   * Returns true when a notification was created/updated.
   */
  async handleFeedChange(account: SocialAccountDocument, value: FeedChangeValue, entryTime?: number): Promise<boolean> {
    // Ignore the Page's own activity (e.g. our own published posts or replies).
    if (value.from?.id === account.platformAccountId) return false;
    if (value.verb !== 'add') return false;

    const who = value.from?.name || 'Someone';
    const snippet = value.message || '';
    const rawTime = value.created_time ?? entryTime;
    const date = rawTime === undefined ? undefined : new Date(
      typeof rawTime === 'number' || /^\d+$/.test(rawTime) ? Number(rawTime) * 1000 : rawTime,
    );
    const stableId = value.item === 'comment' ? value.comment_id : value.item === 'share' ? value.share_id : undefined;
    const identity = stableId ? [account._id.toString(), value.item, value.verb, stableId]
      : [account._id.toString(), value.item, value.verb, value.post_id,
        value.comment_id, value.parent_id, value.from?.id, value.reaction_type, rawTime, snippet];
    const metadata = {
      userId: account.userId.toString(),
      workspaceId: account.workspaceId.toString(),
      platforms: ['facebook'],
      accountName: account.accountName,
      accountIds: [account._id.toString()],
      occurredAt: date && Number.isFinite(date.getTime()) ? date : undefined,
      eventKey: `facebook:${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`,
    };

    if (['comment', 'reaction', 'like', 'share'].includes(value.item) && value.post_id) {
      const pagePrefix = `${account.platformAccountId}_`;
      // Facebook returns bare video IDs on publish and Page-prefixed IDs in feed events.
      const externalIds = value.post_id.startsWith(pagePrefix)
        ? [value.post_id, value.post_id.slice(pagePrefix.length)]
        : [value.post_id, `${pagePrefix}${value.post_id}`];
      const post = await this.postModel
        .findOne({ targets: { $elemMatch: { externalPostId: { $in: externalIds }, accountId: account._id } }, workspaceId: account.workspaceId, isDeleted: false })
        .select('_id')
        .lean();

      // Engagement here is scoped to posts published from CreatorStack to this Page.
      if (!post) return false;
      const reaction = value.reaction_type?.toLowerCase();
      const subject = value.comment_id && value.item !== 'comment' ? 'a comment on your Facebook post' : 'your Facebook post';
      const action = value.item === 'comment' ? 'commented on your Facebook post'
        : value.item === 'share' ? 'shared your Facebook post'
        : value.item === 'like' || reaction === 'like' ? `liked ${subject}`
        : `reacted${reaction ? ` (${reaction})` : ''} to ${subject}`;

      await this.notificationsService.sendNotification({
        ...metadata,
        eventType: value.item === 'like' ? 'reaction' : value.item,
        title: `${who} ${action}`,
        message: snippet || `${who} ${action} on ${account.accountName}.`,
        type: 'info',
        category: 'engagement',
        link: value.item === 'comment' ? commentsLink(post._id, account._id) : `/user/posts/view/${post._id}`,
      });
      return true;
    }

    if (value.item === 'post' || value.item === 'status' || value.item === 'photo' || value.item === 'video') {
      await this.notificationsService.sendNotification({
        ...metadata,
        eventType: 'visitor_post',
        title: `${who} posted on your Facebook Page`,
        message: `${account.accountName}: ${snippet || 'New visitor post'}`,
        type: 'info',
        category: 'engagement',
        link: '/user/connected-accounts',
      });
      return true;
    }

    // Removals and unsupported event types do not create new-activity alerts.
    return false;
  }
}
