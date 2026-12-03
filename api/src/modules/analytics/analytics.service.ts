import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AnalyticsSnapshot, AnalyticsSnapshotDocument } from './schemas/analytics-snapshot.schema';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { Post, PostDocument, PostStatus } from '../posts/schemas/post.schema';
import { SocialAccount, SocialAccountDocument } from '../social-accounts/schemas/social-account.schema';

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(AnalyticsSnapshot.name) private readonly snapshots: Model<AnalyticsSnapshotDocument>,
    @InjectModel(Workspace.name) private readonly workspaces: Model<WorkspaceDocument>,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
  ) {}

  private async scope(workspaceId: string, userId: string) {
    if (!Types.ObjectId.isValid(workspaceId)) throw new BadRequestException('Choose a valid workspace.');
    const id = new Types.ObjectId(workspaceId);
    const user = new Types.ObjectId(userId);
    const workspace = await this.workspaces.findOne({ _id: id, isDeleted: false, $or: [{ ownerId: user }, { 'members.userId': user }] });
    if (!workspace) throw new ForbiddenException('Workspace access denied.');
    const accounts = await this.accounts.find({ workspaceId: id, isDeleted: false }).select('_id platform').lean();
    return { id, accounts, match: { workspaceId: id, accountId: { $in: accounts.map((a) => a._id) } } };
  }

  async getOverview(workspaceId: string, userId: string, timeframe = '30d') {
    if (!['7d', '30d', '90d'].includes(timeframe)) throw new BadRequestException('Invalid reporting period.');
    const { id, accounts, match } = await this.scope(workspaceId, userId);
    const start = new Date(Date.now() - parseInt(timeframe, 10) * 86400000);
    const [rows, publishedPostsCount] = await Promise.all([
      this.snapshots.aggregate([
        { $match: { ...match, date: { $gte: start, $lte: new Date() } } },
        { $group: { _id: '$platform', samples: { $sum: 1 }, impressions: { $sum: '$impressions' }, clicks: { $sum: '$clicks' }, engagements: { $sum: { $add: ['$likes', '$comments', '$shares'] } } } },
      ]),
      this.posts.countDocuments({ workspaceId: id, isDeleted: false, status: PostStatus.PUBLISHED, publishedAt: { $gte: start, $lte: new Date() }, 'targets.accountId': { $in: accounts.map((a) => a._id) } }),
    ]);
    const sum = (field: string) => rows.reduce((n, row) => n + row[field], 0);
    const impressions = rows.length ? sum('impressions') : null;
    const engagements = rows.length ? sum('engagements') : null;
    const metrics = [
      { title: 'Recorded impressions', raw: impressions },
      { title: 'Recorded link clicks', raw: rows.length ? sum('clicks') : null },
      { title: 'Recorded engagements', raw: engagements },
    ];
    return {
      timeframe, stats: metrics.map((m) => ({ ...m, value: m.raw === null ? '—' : m.raw.toLocaleString(), change: null, isPositive: null })),
      platformDistribution: rows.map((r) => ({ platform: r._id, label: r._id, impressions: r.impressions, percentage: impressions ? r.impressions / impressions * 100 : 0, color: '#9760ec' })),
      connectedAccountsCount: accounts.length, publishedPostsCount,
      note: rows.length ? 'Recorded account snapshots only.' : 'No historical analytics snapshots have been collected.',
    };
  }

  async getTrends(workspaceId: string, userId: string, days = 7) {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException('Choose 1 to 90 days.');
    const { match } = await this.scope(workspaceId, userId);
    const start = new Date(); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() - days + 1);
    const rows = await this.snapshots.aggregate([
      { $match: { ...match, date: { $gte: start, $lte: new Date() } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: 'UTC' } }, impressions: { $sum: '$impressions' }, engagements: { $sum: { $add: ['$likes', '$comments', '$shares'] } }, clicks: { $sum: '$clicks' } } },
    ]);
    const categories = Array.from({ length: days }, (_, index) => new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10));
    return { categories, series: ['impressions', 'engagements', 'clicks'].map((name) => ({ name, data: categories.map((day) => rows.find((r) => r._id === day)?.[name] ?? null) })) };
  }

  async getGeography(workspaceId: string, userId: string) {
    await this.scope(workspaceId, userId);
    return { regions: [], note: 'Audience geography has not been collected for this workspace.' };
  }

  async getSentiment(workspaceId: string, userId: string) {
    await this.scope(workspaceId, userId);
    return { overallScore: null, positive: null, neutral: null, negative: null, totalAnalyzed: 0, trend: null, topThemes: [], note: 'Audience sentiment analysis is not available.' };
  }

  async getBestTimeToPost(workspaceId: string, userId: string) {
    await this.scope(workspaceId, userId);
    return { recommendations: [], historicalSampleCount: 0, note: 'Publishing recommendations require a verified performance history.' };
  }
}

