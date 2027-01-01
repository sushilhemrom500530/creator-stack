import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { decryptToken } from '../../common/utils';
import { InstagramClient } from '../../providers/social/instagram/instagram.client';
import { ThreadsClient } from '../../providers/social/threads/threads.client';
import { AiService } from '../ai/ai.service';
import { MessageDirection } from '../inbox/schemas/conversation.schema';
import { Message, MessageDocument } from '../inbox/schemas/message.schema';
import { Post, PostDocument, PostTargetStatus } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountDocument, SocialAccountStatus } from '../social-accounts/schemas/social-account.schema';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { ReportingQueryDto } from './reporting-query.dto';
import { AnalyticsSnapshot, AnalyticsSnapshotDocument } from './schemas/analytics-snapshot.schema';
import { SentimentReport, SentimentReportDocument } from './schemas/sentiment-report.schema';

const DAY_MS = 86_400_000;
/** Fewer posts than this would turn coincidence into advice. */
export const MIN_POSTS_FOR_TIMING = 10;
const MIN_MESSAGES_FOR_SENTIMENT = 5;
const MAX_MESSAGES_FOR_SENTIMENT = 100;
const BLOCK_HOURS = 3;

/** Reads the model's JSON; anything malformed is an error, never a made-up score. */
export function parseSentiment(text: string, total: number) {
  let data: any;
  try { data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { data = null; }
  const counts = [data?.positive, data?.neutral, data?.negative];
  if (counts.some((n) => !Number.isInteger(n) || n < 0) || counts.reduce((a, b) => a + b, 0) !== total) {
    throw new ServiceUnavailableException('The AI assistant returned an unusable answer. Please try again.');
  }
  const themes = Array.isArray(data.themes) ? data.themes.filter((t: unknown) => typeof t === 'string' && t.trim()).slice(0, 5).map((t: string) => t.trim().slice(0, 60)) : [];
  return { positive: counts[0] as number, neutral: counts[1] as number, negative: counts[2] as number, themes: themes as string[] };
}

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(AnalyticsSnapshot.name) private readonly snapshots: Model<AnalyticsSnapshotDocument>,
    @InjectModel(Workspace.name) private readonly workspaces: Model<WorkspaceDocument>,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    @InjectModel(Message.name) private readonly messages: Model<MessageDocument>,
    @InjectModel(SentimentReport.name) private readonly sentiments: Model<SentimentReportDocument>,
    private readonly ai: AiService,
    private readonly instagram: InstagramClient,
    private readonly threads: ThreadsClient,
  ) {}

  /** The accounts a report covers, after checking that the person may see the workspace. */
  private async scope(query: Pick<ReportingQueryDto, 'workspaceId' | 'accountId' | 'platform'>, userId: string) {
    const workspaceId = new Types.ObjectId(query.workspaceId);
    const user = new Types.ObjectId(userId);
    if (!await this.workspaces.exists({ _id: workspaceId, isDeleted: false, $or: [{ ownerId: user }, { 'members.userId': user }] })) {
      throw new ForbiddenException('Workspace access denied.');
    }
    const accounts = await this.accounts.find({
      workspaceId, isDeleted: false,
      ...(query.accountId ? { _id: new Types.ObjectId(query.accountId) } : {}),
      ...(query.platform ? { platform: query.platform as SocialAccount['platform'] } : {}),
    }).lean();
    if (query.accountId && !accounts.length) throw new NotFoundException('Connected account not found in this workspace.');
    return { workspaceId, accounts, ids: accounts.map((a) => a._id) };
  }

  /** Daily totals. Followers keep an account's last known value; views and engagements stay null on days without data. */
  async history(query: ReportingQueryDto, userId: string) {
    const { ids } = await this.scope(query, userId);
    const count = query.timeframe === '7d' ? 7 : query.timeframe === '90d' ? 90 : 30;
    // Today is not finished, so the last day is yesterday.
    const start = Math.floor(Date.now() / DAY_MS) * DAY_MS - count * DAY_MS;
    const rows = await this.snapshots.find({ accountId: { $in: ids }, date: { $gte: new Date(start) } }).sort({ date: 1 }).lean();
    const followers = new Map<string, number>();
    const add = (list: (number | null)[]) => list.reduce<number | null>((sum, n) => (n === null || n === undefined ? sum : (sum ?? 0) + n), null);
    return Array.from({ length: count }, (_, i) => {
      const time = start + i * DAY_MS;
      const day = rows.filter((row) => row.date.getTime() === time);
      for (const row of day) if (row.followers !== null) followers.set(String(row.accountId), row.followers);
      return {
        date: new Date(time).toISOString().slice(0, 10),
        followers: followers.size ? add([...followers.values()]) : null,
        views: add(day.map((row) => row.views)),
        engagements: add(day.map((row) => row.engagements)),
      };
    });
  }

  /** Compares each post with the average of its own account, so a large account does not decide the answer alone. */
  async bestTimes(query: ReportingQueryDto, timezone: string, userId: string) {
    const { workspaceId, ids } = await this.scope(query, userId);
    let clock: Intl.DateTimeFormat;
    try {
      clock = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long', hour: 'numeric', hourCycle: 'h23' });
    } catch {
      throw new BadRequestException('Unknown time zone.');
    }
    const since = new Date(Date.now() - 180 * DAY_MS);
    // The newest posts are still collecting reactions and would drag their time slot down.
    const until = new Date(Date.now() - 2 * DAY_MS);
    const posts = await this.posts.aggregate<{ accountId: Types.ObjectId; publishedAt: Date; engagement: number }>([
      { $match: { workspaceId, isDeleted: false, 'targets.accountId': { $in: ids } } },
      { $unwind: '$targets' },
      { $match: { 'targets.accountId': { $in: ids }, 'targets.status': PostTargetStatus.PUBLISHED, 'targets.publishedAt': { $gte: since, $lte: until }, 'targets.engagement': { $type: 'number' } } },
      { $project: { _id: 0, accountId: '$targets.accountId', publishedAt: '$targets.publishedAt', engagement: '$targets.engagement' } },
    ]);
    const result = { analyzedPosts: posts.length, neededPosts: MIN_POSTS_FOR_TIMING };
    if (posts.length < MIN_POSTS_FOR_TIMING) return { ...result, times: [] };

    const perAccount = new Map<string, number[]>();
    for (const post of posts) perAccount.set(String(post.accountId), [...(perAccount.get(String(post.accountId)) || []), post.engagement]);
    const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    const slots = new Map<string, number[]>();
    for (const post of posts) {
      const usual = average(perAccount.get(String(post.accountId))!);
      if (!usual) continue;
      const parts = clock.formatToParts(post.publishedAt);
      const part = (type: string) => parts.find((p) => p.type === type)!.value;
      const key = `${part('weekday')}|${Math.floor((Number(part('hour')) % 24) / BLOCK_HOURS) * BLOCK_HOURS}`;
      slots.set(key, [...(slots.get(key) || []), post.engagement / usual]);
    }
    const times = [...slots].filter(([, ratios]) => ratios.length >= 2)
      .map(([key, ratios]) => ({ day: key.split('|')[0], fromHour: Number(key.split('|')[1]), toHour: Number(key.split('|')[1]) + BLOCK_HOURS, posts: ratios.length, comparedToUsual: Math.round(average(ratios) * 100) - 100 }))
      .filter((slot) => slot.comparedToUsual > 0)
      .sort((a, b) => b.comparedToUsual - a.comparedToUsual || b.posts - a.posts).slice(0, 3);
    return { ...result, times };
  }

  /** Followers by country, as Instagram and Threads report it. */
  async audience(query: ReportingQueryDto, userId: string) {
    const { accounts } = await this.scope(query, userId);
    const supported = accounts.filter((a) => ['instagram', 'threads'].includes(a.platform) && a.status === SocialAccountStatus.ACTIVE);
    const lists = await Promise.all(supported.map(async (account) => {
      try {
        const client = account.platform === 'instagram' ? this.instagram : this.threads;
        return await client.getFollowerCountries(account.platformAccountId, decryptToken(account.accessTokenEncrypted));
      } catch { return []; }
    }));
    const totals = new Map<string, number>();
    for (const { country, followers } of lists.flat()) totals.set(country, (totals.get(country) || 0) + followers);
    const total = [...totals.values()].reduce((a, b) => a + b, 0);
    return {
      countries: [...totals].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([country, followers]) => ({ country, followers, percentage: Math.round((followers / total) * 1000) / 10 })),
      note: total ? null : supported.length
        ? 'No location data yet. Instagram and Threads share it once an account has at least 100 followers.'
        : 'Instagram and Threads share where followers live. Connect one of them to see this.',
    };
  }

  async getSentiment(workspaceId: string, userId: string) {
    const scope = await this.scope({ workspaceId }, userId);
    const report = await this.sentiments.findOne({ workspaceId: scope.workspaceId }).select('-_id positive neutral negative themes analyzedAt').lean();
    return { report };
  }

  /** Runs only when someone asks for it: it uses AI tokens and sends message texts to the AI provider. */
  async analyseSentiment(workspaceId: string, userId: string) {
    const scope = await this.scope({ workspaceId }, userId);
    const rows = await this.messages.find({
      workspaceId: scope.workspaceId, direction: MessageDirection.INBOUND, text: { $gt: '' }, sentAt: { $gte: new Date(Date.now() - 30 * DAY_MS) },
    }).sort({ sentAt: -1 }).limit(MAX_MESSAGES_FOR_SENTIMENT).select('text').lean();
    if (rows.length < MIN_MESSAGES_FOR_SENTIMENT) {
      throw new BadRequestException(`At least ${MIN_MESSAGES_FOR_SENTIMENT} received messages from the last 30 days are needed.`);
    }
    const answer = await this.ai.classifyMessages(userId, workspaceId, rows.map((row) => row.text || ''));
    const result = { ...parseSentiment(answer, rows.length), analyzedAt: new Date() };
    await this.sentiments.updateOne({ workspaceId: scope.workspaceId }, { $set: result }, { upsert: true });
    return { report: result };
  }
}
