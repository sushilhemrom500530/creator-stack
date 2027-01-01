import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { decryptToken } from '../../common/utils';
import { FacebookClient } from '../../providers/social/facebook/facebook.client';
import { InstagramClient } from '../../providers/social/instagram/instagram.client';
import { ThreadsClient } from '../../providers/social/threads/threads.client';
import { Post, PostDocument, PostTargetStatus } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountDocument, SocialAccountStatus, SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { AnalyticsSnapshot, AnalyticsSnapshotDocument } from './schemas/analytics-snapshot.schema';
import { WorkspaceReportingService } from './workspace-reporting.service';

const DAY_MS = 86_400_000;
/** A post has collected nearly all of its reactions after two weeks. */
const POST_TRACKING_DAYS = 14;
const PARALLEL = 5;
const PLATFORMS = [SocialPlatform.FACEBOOK, SocialPlatform.INSTAGRAM, SocialPlatform.THREADS];

const utcDay = (time: number) => new Date(Math.floor(time / DAY_MS) * DAY_MS);

async function inBatches<T>(items: T[], work: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += PARALLEL) await Promise.all(items.slice(i, i + PARALLEL).map(work));
}

/** Platforms only report the recent past, so yesterday's numbers are stored every day. */
@Injectable()
export class DailyAnalyticsService {
  private readonly logger = new Logger(DailyAnalyticsService.name);
  private running = false;

  constructor(
    @InjectModel(AnalyticsSnapshot.name) private readonly snapshots: Model<AnalyticsSnapshotDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    private readonly reporting: WorkspaceReportingService,
    private readonly facebook: FacebookClient,
    private readonly instagram: InstagramClient,
    private readonly threads: ThreadsClient,
  ) {}

  /** Runs every few hours: days that are already stored are skipped, so a failed run is made up for the same day. */
  @Cron('0 15 3,9,15,21 * * *', { timeZone: 'UTC' })
  async collect(now = Date.now()): Promise<{ accounts: number; posts: number }> {
    const result = { accounts: 0, posts: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      const end = utcDay(now);
      const date = new Date(end.getTime() - DAY_MS);
      const stored = await this.snapshots.distinct('accountId', { date });
      const accounts = await this.accounts.find({
        _id: { $nin: stored }, platform: { $in: PLATFORMS }, status: SocialAccountStatus.ACTIVE, isDeleted: false, autoSyncAnalytics: { $ne: false }, 'metadata.connectionType': { $ne: 'profile' },
      }).lean();
      await inBatches(accounts, async (account) => {
        const metrics = await this.reporting.fetchMetrics(account as never, date, end);
        if (metrics.availability === 'unavailable') return;
        const { followers, views, reach, likes, comments, shares, engagements } = metrics;
        await this.snapshots.updateOne({ accountId: account._id, date }, {
          $set: { workspaceId: account.workspaceId, platform: account.platform, followers, views, reach, likes, comments, shares, engagements },
        }, { upsert: true });
        result.accounts++;
      });
      result.posts = await this.collectPosts(now);
      this.logger.log(`Stored analytics for ${result.accounts} account(s) and ${result.posts} post(s).`);
    } catch (error: any) {
      this.logger.error(`Daily analytics failed: ${error.message}`);
    } finally {
      this.running = false;
    }
    return result;
  }

  private async collectPosts(now: number): Promise<number> {
    const since = new Date(now - POST_TRACKING_DAYS * DAY_MS);
    const posts = await this.posts.find({
      isDeleted: false, targets: { $elemMatch: { platform: { $in: PLATFORMS }, status: PostTargetStatus.PUBLISHED, publishedAt: { $gte: since }, externalPostId: { $gt: '' } } },
    }).select('targets').lean();
    const targets = posts.flatMap((post) => post.targets
      .filter((t) => PLATFORMS.includes(t.platform) && t.status === PostTargetStatus.PUBLISHED && t.externalPostId && t.publishedAt && t.publishedAt >= since)
      .map((target) => ({ postId: post._id as Types.ObjectId, target })));
    const accounts = new Map((await this.accounts.find({
      _id: { $in: targets.map(({ target }) => target.accountId) }, status: SocialAccountStatus.ACTIVE, isDeleted: false, autoSyncAnalytics: { $ne: false },
    }).lean()).map((a) => [String(a._id), a]));

    let stored = 0;
    await inBatches(targets, async ({ postId, target }) => {
      const account = accounts.get(String(target.accountId));
      if (!account) return;
      const engagement = await this.engagementOf(target.platform, target.externalPostId!, account.accessTokenEncrypted);
      if (engagement === null) return;
      await this.posts.updateOne({ _id: postId, 'targets.accountId': target.accountId }, { $set: { 'targets.$.engagement': engagement } }, { timestamps: false });
      stored++;
    });
    return stored;
  }

  private async engagementOf(platform: string, postId: string, encryptedToken: string): Promise<number | null> {
    try {
      const token = decryptToken(encryptedToken);
      if (platform === 'instagram') return await this.instagram.getMediaEngagement(postId, token);
      if (platform === 'threads') return await this.threads.getMediaEngagement(postId, token);
      const { metrics } = await this.facebook.getPostEngagement(postId, token, false);
      return metrics.reactions === null ? null : metrics.reactions + (metrics.comments ?? 0) + (metrics.shares ?? 0);
    } catch {
      return null;
    }
  }
}
