import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { SocialAccount, SocialAccountDocument } from '../social-accounts/schemas/social-account.schema';
import { Post, PostDocument, PostStatus, PostTarget } from '../posts/schemas/post.schema';
import { Conversation, ConversationDocument } from '../inbox/schemas/conversation.schema';
import { Notification, NotificationDocument } from '../notifications/schemas/notification.schema';
import { SocialProviderFactory } from '../../providers/social/social-provider.factory';
import { FacebookClient } from '../../providers/social/facebook/facebook.client';
import { decryptToken } from '../../common/utils';
import { ReportingQueryDto } from './reporting-query.dto';

// Missing metrics stay null. In particular, a successful API response with no metric is not zero.
export function readInsight(rows: unknown, names: string[]): number | null {
  if (!Array.isArray(rows)) return null;
  for (const name of names) {
    const row = rows.find((r) => r?.name === name);
    if (!row) continue;
    if (typeof row.total_value?.value === 'number') return row.total_value.value;
    const values = row.values?.map((v: { value: unknown }) => v.value);
    if (values?.length && values.every((v: unknown) => typeof v === 'number' && Number.isFinite(v))) {
      return values.reduce((sum: number, v: number) => sum + v, 0);
    }
  }
  return null;
}

/** Keep the list envelope, but derive account-specific fields only from its targets. */
export function scopeReportPost<T extends { status: string; baseContent: string; publishedAt?: Date | null; scheduledAt?: Date | null; targets: PostTarget[] }>(post: T, accountId?: string): T {
  if (!accountId) return post;
  const targets = post.targets.filter((target) => target.accountId.toString() === accountId);
  const states = targets.map((target) => target.status as string);
  let status = post.status;
  if (post.status !== PostStatus.ARCHIVED) {
    if (states.every((state) => state === 'published')) status = PostStatus.PUBLISHED;
    else if (states.includes('processing')) status = PostStatus.PUBLISHING;
    else if (states.includes('awaiting_share')) status = PostStatus.AWAITING_SHARE;
    else if (states.includes('published')) status = PostStatus.PARTIALLY_PUBLISHED;
    else if (states.every((state) => state === 'failed')) status = PostStatus.FAILED;
    else if (states.every((state) => state === 'cancelled')) status = PostStatus.ARCHIVED;
    else if (states.includes('pending') && ![PostStatus.DRAFT, PostStatus.SCHEDULED].includes(post.status as PostStatus)) status = PostStatus.PUBLISHING;
  }
  const dates = targets.filter((target) => target.status === 'published' && target.publishedAt).map((target) => target.publishedAt!.getTime());
  return { ...post, targets, status, baseContent: targets[0]?.platformContent || post.baseContent,
    publishedAt: dates.length ? new Date(Math.max(...dates)) : null,
    scheduledAt: status === PostStatus.SCHEDULED ? post.scheduledAt : null };
}

@Injectable()
export class WorkspaceReportingService {
  private readonly cache = new Map<string, { expires: number; value: Promise<unknown> }>();

  constructor(
    @InjectModel(Workspace.name) private readonly workspaces: Model<WorkspaceDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(Conversation.name) private readonly conversations: Model<ConversationDocument>,
    @InjectModel(Notification.name) private readonly notifications: Model<NotificationDocument>,
    private readonly providers: SocialProviderFactory,
    private readonly facebook: FacebookClient,
  ) {}

  private async authorize(workspaceId: string, userId: string) {
    const workspace = await this.workspaces.findOne({ _id: new Types.ObjectId(workspaceId), isDeleted: false,
      $or: [{ ownerId: new Types.ObjectId(userId) }, { 'members.userId': new Types.ObjectId(userId) }] });
    if (!workspace) throw new ForbiddenException('Workspace access denied.');
  }

  async report(query: ReportingQueryDto, userId: string) {
    await this.authorize(query.workspaceId, userId);
    const workspaceId = new Types.ObjectId(query.workspaceId);
    const days = query.timeframe === '7d' ? 7 : query.timeframe === '90d' ? 90 : 30;
    const end = new Date();
    const start = new Date(end);
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - days + 1);
    const accounts = await this.accounts.find({ workspaceId, isDeleted: false })
      .select('platform accountName username profilePictureUrl followersCount status lastSyncedAt metadata.connectionType metadata.canPublish').lean();
    if (query.accountId && !accounts.some((a) => a._id.toString() === query.accountId)) {
      throw new NotFoundException('Connected account not found in this workspace.');
    }
    const selected = accounts.filter((a) => !query.accountId || a._id.toString() === query.accountId);
    const ids = selected.map((a) => a._id);
    const match = { workspaceId, isDeleted: false, 'targets.accountId': { $in: ids } };
    const notificationMatch = { workspaceId, userId: new Types.ObjectId(userId), dismissed: { $ne: true },
      ...(query.accountId ? { accountIds: new Types.ObjectId(query.accountId) } : {}) };
    const [counts, timeline, recent, upcoming, unread, activity, unreadNotifications] = await Promise.all([
      this.posts.aggregate([
        { $match: match }, { $unwind: '$targets' }, { $match: { 'targets.accountId': { $in: ids } } },
        { $group: { _id: '$targets.accountId',
          published: { $sum: { $cond: [{ $and: [{ $eq: ['$targets.status', 'published'] }, { $gte: ['$targets.publishedAt', start] }, { $lte: ['$targets.publishedAt', end] }] }, 1, 0] } },
          scheduled: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'scheduled'] }, { $eq: ['$targets.status', 'pending'] }] }, 1, 0] } },
          drafts: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$targets.status', 'failed'] }, 1, 0] } },
        } },
      ]),
      this.posts.aggregate([
        { $match: match }, { $unwind: '$targets' },
        { $match: { 'targets.accountId': { $in: ids }, 'targets.status': 'published', 'targets.publishedAt': { $gte: start, $lte: end } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$targets.publishedAt', timezone: 'UTC' } }, published: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      this.posts.find(match).select('baseContent status scheduledAt publishedAt createdAt targets.accountId targets.platform targets.platformContent targets.status targets.publishedAt').sort({ createdAt: -1 }).limit(5).lean(),
      this.posts.find({ ...match, status: PostStatus.SCHEDULED,
        ...(query.accountId ? { targets: { $elemMatch: { accountId: new Types.ObjectId(query.accountId), status: 'pending' } } } : {}),
      }).select('baseContent status scheduledAt publishedAt targets.accountId targets.platform targets.platformContent targets.status targets.publishedAt').sort({ scheduledAt: 1 }).limit(5).lean(),
      this.conversations.aggregate([{ $match: { workspaceId, socialAccountId: { $in: ids } } }, { $group: { _id: '$socialAccountId', unread: { $sum: '$unreadCount' }, conversations: { $sum: 1 } } }]),
      this.notifications.find(notificationMatch).select('title message type read createdAt link').sort({ createdAt: -1 }).limit(5).lean(),
      this.notifications.countDocuments({ ...notificationMatch, read: false }),
    ]);
    return {
      timeframe: query.timeframe || '30d', start, end, generatedAt: end,
      accounts: accounts.map((a) => ({ id: a._id.toString(), platform: a.platform, name: a.accountName,
        username: a.username, avatar: a.profilePictureUrl, status: a.status, lastSyncedAt: a.lastSyncedAt,
        personal: a.metadata?.connectionType === 'profile',
        followers: a.metadata?.connectionType === 'profile' ? null : a.followersCount ?? null,
        ...(counts.find((c) => c._id.toString() === a._id.toString()) || { published: 0, scheduled: 0, drafts: 0, failed: 0 }),
        unreadMessages: unread.find((c) => c._id.toString() === a._id.toString())?.unread ?? 0,
        conversations: unread.find((c) => c._id.toString() === a._id.toString())?.conversations ?? 0,
      })),
      timeline: Array.from({ length: days }, (_, index) => {
        const date = new Date(start); date.setUTCDate(date.getUTCDate() + index);
        const key = date.toISOString().slice(0, 10);
        return { date: key, published: timeline.find((row) => row._id === key)?.published ?? 0 };
      }), recent: recent.map((post) => scopeReportPost(post, query.accountId)),
      upcoming: upcoming.map((post) => scopeReportPost(post, query.accountId)), activity, unreadNotifications,
    };
  }

  async accountMetrics(query: ReportingQueryDto, userId: string) {
    await this.authorize(query.workspaceId, userId);
    if (!query.accountId) throw new NotFoundException('Choose a connected account.');
    const account = await this.accounts.findOne({ _id: new Types.ObjectId(query.accountId), workspaceId: new Types.ObjectId(query.workspaceId), isDeleted: false }).lean();
    if (!account) throw new NotFoundException('Connected account not found in this workspace.');
    const empty = { followers: null, pageLikes: null, views: null, reach: null, likes: null, comments: null, shares: null, clicks: null, engagements: null };
    if (account.metadata?.connectionType === 'profile') return { ...empty, note: 'Personal Facebook profiles do not provide audience, friends or post insights to this connection.', fetchedAt: null };
    if (account.status !== 'active') return { ...empty, note: 'Reconnect this account to refresh platform metrics.', fetchedAt: null };
    if (!this.providers.hasProvider(account.platform)) return { ...empty, note: 'Live insights are not yet supported for this platform.', fetchedAt: null };
    const key = `${account._id}:${query.timeframe || '30d'}:${account.lastSyncedAt?.getTime()}`;
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    if (this.cache.size >= 500) this.cache.delete(this.cache.keys().next().value!);
    const value = (async () => {
      const result: { [K in keyof typeof empty]: number | null } & { note: string; fetchedAt: string | null } = { ...empty, note: '', fetchedAt: null };
      try {
        const token = decryptToken(account.accessTokenEncrypted);
        const days = query.timeframe === '7d' ? 7 : query.timeframe === '90d' ? 90 : 30;
        const provider = this.providers.getProvider(account.platform);
        const endDate = new Date(); const startDate = new Date(endDate.getTime() - days * 86400000);
        const [profile, insights] = await Promise.allSettled([
          account.platform === 'facebook' ? this.facebook.getPageDetails(account.platformAccountId, token) : Promise.resolve(null),
          provider.getAnalytics?.({ accountId: account._id.toString(), workspaceId: query.workspaceId, userId, platform: account.platform, platformAccountId: account.platformAccountId, accessToken: token, metadata: account.metadata }, { startDate, endDate }),
        ]);
        if (profile.status === 'fulfilled' && profile.value) {
          result.followers = profile.value.followers_count ?? null;
          result.pageLikes = profile.value.fan_count ?? null;
        }
        const rows = insights.status === 'fulfilled' ? insights.value?.rawMetrics?.insights : null;
        result.views = readInsight(rows, ['views', 'page_media_view', 'page_impressions', 'impressions']);
        result.reach = readInsight(rows, ['reach', 'page_impressions_unique']);
        result.likes = readInsight(rows, ['likes']);
        result.comments = readInsight(rows, ['comments', 'replies']);
        const shares = readInsight(rows, ['shares', 'reposts']);
        const quotes = readInsight(rows, ['quotes']);
        result.shares = shares === null ? quotes : shares + (quotes ?? 0);
        result.clicks = readInsight(rows, ['clicks', 'page_consumptions']);
        result.engagements = readInsight(rows, ['total_interactions', 'page_post_engagements']);
        if (result.engagements === null && result.likes !== null && result.comments !== null && result.shares !== null) result.engagements = result.likes + result.comments + result.shares;
        result.fetchedAt = new Date().toISOString();
        if ((Object.keys(empty) as (keyof typeof empty)[]).some((k) => result[k] === null)) result.note = 'Some metrics are unavailable for this account or its granted permissions.';
      } catch { result.note = 'Platform metrics could not be refreshed. Check the account connection and try again.'; }
      return result;
    })();
    this.cache.set(key, { expires: Date.now() + 300_000, value });
    return value;
  }
}
