import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { SocialAccount, SocialAccountDocument, SocialAccountStatus } from '../social-accounts/schemas/social-account.schema';
import { Post, PostDocument, PostStatus } from '../posts/schemas/post.schema';
import { AiUsage, AiUsageDocument } from '../ai/schemas/ai-usage.schema';
import { Plan, PlanDocument } from '../billing/schemas/plan.schema';
import { ENTITLED_STATUSES, Subscription, SubscriptionDocument } from '../billing/schemas/subscription.schema';
import { Transaction, TransactionDocument } from '../billing/schemas/transaction.schema';
import { startOfMonth } from '../billing/entitlements.service';
import { Ticket, TicketDocument, TicketStatus } from '../support/schemas/ticket.schema';
import { AuditLogService } from '../audit-log/audit-log.service';
import { containsText } from '../../common/utils/regex.util';
import { Status } from '../../common/enums/status.enum';
import { ListAccountsDto, ListPostsDto, ListSubscribersDto, ListTransactionsDto, ListWorkspacesDto, PageDto } from './admin.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const PERSON = 'name email avatar';
const ACCOUNT_FIELDS = 'platform accountName username profilePictureUrl status followersCount lastSyncedAt lastError tokenExpiresAt createdAt userId workspaceId';
const sum = (field: string | number) => ({ $sum: field });

/** Read-only views over all customers, plus the few actions administrators need. */
@Injectable()
export class AdminService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Workspace.name) private readonly workspaces: Model<WorkspaceDocument>,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(AiUsage.name) private readonly aiUsage: Model<AiUsageDocument>,
    @InjectModel(Plan.name) private readonly plans: Model<PlanDocument>,
    @InjectModel(Subscription.name) private readonly subscriptions: Model<SubscriptionDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(Ticket.name) private readonly tickets: Model<TicketDocument>,
    private readonly config: ConfigService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ───────────────────────────── Dashboard and analytics ─────────────────────────────

  async overview() {
    const since = new Date(Date.now() - 30 * DAY_MS);
    const live = { isDeleted: { $ne: true } };
    const [totalUsers, activeUsers, newUsers, workspaces, accounts, brokenAccounts, published, failed, scheduled, openTickets, ai, revenue, recentUsers, recentFailures] = await Promise.all([
      this.users.countDocuments(live),
      this.users.countDocuments({ ...live, lastLoginAt: { $gte: since } }),
      this.users.countDocuments({ ...live, createdAt: { $gte: since } }),
      this.workspaces.countDocuments({ isDeleted: false }),
      this.accounts.countDocuments({ isDeleted: false }),
      this.accounts.countDocuments({ isDeleted: false, status: { $ne: SocialAccountStatus.ACTIVE } }),
      this.posts.countDocuments({ isDeleted: false, publishedAt: { $gte: since } }),
      this.posts.countDocuments({ isDeleted: false, status: PostStatus.FAILED, updatedAt: { $gte: since } }),
      this.posts.countDocuments({ isDeleted: false, status: PostStatus.SCHEDULED }),
      this.tickets.countDocuments({ status: TicketStatus.OPEN }),
      this.aiTotals(startOfMonth()),
      this.revenue(since),
      this.users.find(live).select('name email avatar createdAt status').sort({ createdAt: -1 }).limit(6).lean(),
      this.posts.find({ isDeleted: false, status: { $in: [PostStatus.FAILED, PostStatus.PARTIALLY_PUBLISHED] } })
        .select('baseContent status updatedAt workspaceId targets.platform targets.status targets.errorMessage').sort({ updatedAt: -1 }).limit(6).populate('workspaceId', 'name').lean(),
    ]);
    return {
      users: { total: totalUsers, active: activeUsers, new: newUsers }, workspaces,
      accounts: { total: accounts, needAttention: brokenAccounts },
      posts: { published, failed, scheduled }, openTickets, aiTokensThisMonth: ai.tokens, revenue,
      recentUsers, recentFailures, integrations: this.integrations(),
    };
  }

  /** Which optional services have credentials. Never returns the credentials themselves. */
  private integrations() {
    const has = (...keys: string[]) => keys.every((key) => !!this.config.get<string>(key));
    return [
      { name: 'Email', configured: has('NODE_MAILER_EMAIL', 'NODE_MAILER_PASSWORD') },
      { name: 'Meta (Facebook, Instagram, Threads)', configured: has('META_APP_ID', 'META_APP_SECRET') },
      { name: 'LinkedIn', configured: has('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET') },
      { name: 'X', configured: has('TWITTER_CLIENT_ID', 'TWITTER_CLIENT_SECRET') },
      { name: 'AI', configured: has('GEMINI_API_KEY') || has('OPENAI_API_KEY') },
      { name: 'Payments', configured: has('STRIPE_SECRET_KEY') },
      { name: 'Payment updates', configured: has('STRIPE_WEBHOOK_SECRET') },
      { name: 'Media storage', configured: has('CLOUDINARY_URL') || has('CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET') || has('AWS_S3_BUCKET') },
    ];
  }

  /** Estimated from current plan prices; the money actually received is in `paid`. Amounts are per currency. */
  private async revenue(since: Date) {
    const [recurring, paid, subscribers] = await Promise.all([
      this.subscriptions.aggregate([
        { $match: { source: 'stripe', status: { $in: ['active', 'past_due'] } } },
        { $lookup: { from: this.plans.collection.name, localField: 'planId', foreignField: '_id', as: 'plan' } },
        { $unwind: '$plan' },
        { $group: { _id: '$plan.currency', amount: sum({ $cond: [{ $eq: ['$interval', 'year'] }, { $divide: ['$plan.yearlyPrice', 12] }, '$plan.monthlyPrice'] } as any) } },
      ]),
      this.transactions.aggregate([{ $match: { status: 'paid', issuedAt: { $gte: since } } }, { $group: { _id: '$currency', amount: sum('$amount') } }]),
      this.subscriptions.countDocuments({ source: 'stripe', status: { $in: ENTITLED_STATUSES } }),
    ]);
    const money = (rows: any[]) => rows.map((row) => ({ currency: row._id, amount: Math.round(row.amount) }));
    return { monthlyRecurring: money(recurring), paidLast30Days: money(paid), subscribers };
  }

  async analytics(days = 30) {
    const { from, dates } = this.period(days);
    const [signups, published, failed, platforms, statuses, topWorkspaces] = await Promise.all([
      this.daily(this.users, 'createdAt', from, { isDeleted: { $ne: true } }),
      this.daily(this.posts, 'publishedAt', from, { isDeleted: false }),
      this.daily(this.posts, 'updatedAt', from, { isDeleted: false, status: PostStatus.FAILED }),
      this.posts.aggregate([
        { $match: { isDeleted: false, updatedAt: { $gte: from } } }, { $unwind: '$targets' },
        { $match: { 'targets.status': { $in: ['published', 'failed'] } } },
        { $group: { _id: '$targets.platform', published: sum({ $cond: [{ $eq: ['$targets.status', 'published'] }, 1, 0] } as any), failed: sum({ $cond: [{ $eq: ['$targets.status', 'failed'] }, 1, 0] } as any) } },
        { $sort: { published: -1 } },
      ]),
      this.posts.aggregate([{ $match: { isDeleted: false, createdAt: { $gte: from } } }, { $group: { _id: '$status', count: sum(1) } }]),
      this.topWorkspaces(this.posts, { isDeleted: false, publishedAt: { $gte: from } }, 1),
    ]);
    return {
      days, dates,
      series: { signups: this.fill(dates, signups), published: this.fill(dates, published), failed: this.fill(dates, failed) },
      platforms: platforms.map(({ _id, ...row }) => ({ platform: _id, ...row })),
      statuses: Object.fromEntries(statuses.map((row) => [row._id, row.count])), topWorkspaces,
    };
  }

  async ai(days = 30) {
    const { from, dates } = this.period(days);
    const match = { createdAt: { $gte: from } };
    const group = (field: string) => this.aiUsage.aggregate([
      { $match: match }, { $group: { _id: `$${field}`, tokens: sum('$totalTokens'), requests: sum(1) } }, { $sort: { tokens: -1 } },
    ]).then((rows) => rows.map(({ _id, ...row }) => ({ name: _id, ...row })));
    const [totals, month, daily, features, models, topWorkspaces, recent] = await Promise.all([
      this.aiTotals(from), this.aiTotals(startOfMonth()), this.daily(this.aiUsage, 'createdAt', from, {}, '$totalTokens'),
      group('feature'), group('aiModel'), this.topWorkspaces(this.aiUsage, match, '$totalTokens'),
      // The prompts and answers belong to the customers, so staff see only the metadata.
      this.aiUsage.find(match).select('feature aiModel totalTokens createdAt userId workspaceId').sort({ createdAt: -1 }).limit(20)
        .populate('userId', 'name email').populate('workspaceId', 'name').lean(),
    ]);
    return { days, dates, totals, tokensThisMonth: month.tokens, series: this.fill(dates, daily), features, models, topWorkspaces, recent };
  }

  private async aiTotals(from: Date) {
    const [row] = await this.aiUsage.aggregate([{ $match: { createdAt: { $gte: from } } }, { $group: { _id: null, tokens: sum('$totalTokens'), requests: sum(1) } }]);
    return { tokens: row?.tokens || 0, requests: row?.requests || 0 };
  }

  private topWorkspaces(model: Model<any>, match: object, value: string | number) {
    return model.aggregate([
      { $match: match }, { $group: { _id: '$workspaceId', value: sum(value) } }, { $sort: { value: -1 } }, { $limit: 8 },
      { $lookup: { from: this.workspaces.collection.name, localField: '_id', foreignField: '_id', as: 'workspace' } },
      { $project: { value: 1, name: { $ifNull: [{ $first: '$workspace.name' }, 'Removed workspace'] } } },
    ]);
  }

  private period(days: number) {
    const today = new Date();
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days + 1));
    return { from, dates: Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * DAY_MS).toISOString().slice(0, 10)) };
  }

  private daily(model: Model<any>, field: string, from: Date, match: object, value: string | number = 1): Promise<Array<{ _id: string; value: number }>> {
    return model.aggregate([
      { $match: { ...match, [field]: { $gte: from } } },
      { $group: { _id: { $dateToString: { date: `$${field}`, format: '%Y-%m-%d' } }, value: sum(value) } },
    ]).exec();
  }

  private fill(dates: string[], rows: Array<{ _id: string; value: number }>) {
    const values = new Map(rows.map((row) => [row._id, row.value]));
    return dates.map((date) => values.get(date) || 0);
  }

  // ───────────────────────────── Lists ─────────────────────────────

  private async page(model: Model<any>, filter: Record<string, any>, query: PageDto, options: { select?: string; sort?: Record<string, 1 | -1>; populate?: Array<[string, string]>; extra?: object } = {}) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    let find = model.find(filter).sort({ ...(options.sort || { createdAt: -1 }), _id: -1 }).skip((page - 1) * limit).limit(limit);
    if (options.select) find = find.select(options.select) as any;
    for (const [path, fields] of options.populate || []) find = find.populate(path, fields) as any;
    const [data, total] = await Promise.all([find.lean().exec(), model.countDocuments(filter)]);
    return { message: 'Retrieved.', data: data as any[], meta: { total, page, limit, totalPages: Math.ceil(total / limit), ...options.extra } };
  }

  private userIds(search: string) {
    return this.users.find({ $or: [{ name: containsText(search) }, { email: containsText(search) }] }).limit(500).distinct('_id');
  }

  private workspaceIds(search: string) {
    return this.workspaces.find({ name: containsText(search) }).limit(500).distinct('_id');
  }

  async listWorkspaces(query: ListWorkspacesDto) {
    const filter: Record<string, any> = { isDeleted: query.status === 'deleted' };
    if (query.search?.trim()) filter.$or = [{ name: containsText(query.search) }, { ownerId: { $in: await this.userIds(query.search) } }];
    const result = await this.page(this.workspaces, filter, query, { select: 'name slug logo ownerId members isDeleted deletedAt createdAt', populate: [['ownerId', PERSON]] });
    const ids = result.data.map((w) => w._id);
    const count = (model: Model<any>) => model.aggregate([{ $match: { workspaceId: { $in: ids }, isDeleted: false } } as PipelineStage, { $group: { _id: '$workspaceId', count: sum(1) } }] as PipelineStage[])
      .then((rows) => new Map(rows.map((row) => [String(row._id), row.count])));
    const [accounts, posts] = await Promise.all([count(this.accounts), count(this.posts)]);
    return {
      ...result,
      data: result.data.map(({ members, ...w }) => ({ ...w, memberCount: members?.length || 0, accountCount: accounts.get(String(w._id)) || 0, postCount: posts.get(String(w._id)) || 0 })),
    };
  }

  async workspace(id: string) {
    const workspaceId = this.toId(id, 'Workspace');
    const workspace = await this.workspaces.findById(workspaceId).populate('ownerId', PERSON).populate('members.userId', PERSON).lean();
    if (!workspace) throw new NotFoundException('Workspace not found.');
    const [accounts, statuses] = await Promise.all([
      this.accounts.find({ workspaceId, isDeleted: false }).select(ACCOUNT_FIELDS).lean(),
      this.posts.aggregate([{ $match: { workspaceId, isDeleted: false } }, { $group: { _id: '$status', count: sum(1) } }]),
    ]);
    return { ...workspace, accounts, posts: Object.fromEntries(statuses.map((row) => [row._id, row.count])) };
  }

  async setWorkspaceDeleted(adminId: string, id: string, isDeleted: boolean) {
    const workspace = await this.workspaces.findByIdAndUpdate(this.toId(id, 'Workspace'), { $set: { isDeleted, deletedAt: isDeleted ? new Date() : null } });
    if (!workspace) throw new NotFoundException('Workspace not found.');
    this.audit(adminId, isDeleted ? 'WORKSPACE_DELETED_BY_ADMIN' : 'WORKSPACE_RESTORED', `workspace:${id}`, workspace.name);
    return { message: isDeleted ? 'Workspace deleted. You can restore it later.' : 'Workspace restored.' };
  }

  async listAccounts(query: ListAccountsDto) {
    const filter: Record<string, any> = { isDeleted: false };
    if (query.platform) filter.platform = query.platform;
    if (query.status) filter.status = query.status;
    if (query.search?.trim()) {
      filter.$or = [
        { accountName: containsText(query.search) }, { username: containsText(query.search) },
        { userId: { $in: await this.userIds(query.search) } }, { workspaceId: { $in: await this.workspaceIds(query.search) } },
      ];
    }
    return this.page(this.accounts, filter, query, { select: ACCOUNT_FIELDS, populate: [['userId', PERSON], ['workspaceId', 'name']] });
  }

  /** Connection health and recent publishing results for each platform. */
  async platforms() {
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [accounts, targets] = await Promise.all([
      this.accounts.aggregate([
        { $match: { isDeleted: false } },
        { $group: { _id: '$platform', accounts: sum(1), healthy: sum({ $cond: [{ $eq: ['$status', SocialAccountStatus.ACTIVE] }, 1, 0] } as any) } },
      ]),
      this.posts.aggregate([
        { $match: { isDeleted: false, updatedAt: { $gte: since } } }, { $unwind: '$targets' },
        { $group: { _id: { platform: '$targets.platform', status: '$targets.status' }, count: sum(1) } },
      ]),
    ]);
    const count = (platform: string, status: string) => targets.find((t) => t._id.platform === platform && t._id.status === status)?.count || 0;
    const names = [...new Set([...accounts.map((a) => a._id), ...targets.map((t) => t._id.platform)])].sort();
    return names.map((platform) => {
      const row = accounts.find((a) => a._id === platform);
      return { platform, accounts: row?.accounts || 0, healthy: row?.healthy || 0, published: count(platform, 'published'), failed: count(platform, 'failed') };
    });
  }

  async listPosts(query: ListPostsDto) {
    const filter: Record<string, any> = { isDeleted: false };
    if (query.status) filter.status = query.status;
    if (query.platform) filter['targets.platform'] = query.platform;
    if (query.workspaceId) filter.workspaceId = new Types.ObjectId(query.workspaceId);
    if (query.search?.trim()) {
      filter.$or = [{ baseContent: containsText(query.search) }, { userId: { $in: await this.userIds(query.search) } }, ...(query.workspaceId ? [] : [{ workspaceId: { $in: await this.workspaceIds(query.search) } }])];
    }
    return this.page(this.posts, filter, query, {
      select: 'baseContent mediaUrls status scheduledAt publishedAt createdAt userId workspaceId targets.platform targets.status',
      populate: [['userId', PERSON], ['workspaceId', 'name']],
    });
  }

  async post(id: string) {
    const post = await this.posts.findOne({ _id: this.toId(id, 'Post'), isDeleted: false })
      .populate('userId', PERSON).populate('workspaceId', 'name').populate('targets.accountId', 'accountName username profilePictureUrl').lean();
    if (!post) throw new NotFoundException('Post not found.');
    return post;
  }

  /** Removes a post from CreatorStack. It cannot take down what is already on a social network. */
  async removePost(adminId: string, id: string) {
    const post = await this.posts.findOneAndUpdate(
      { _id: this.toId(id, 'Post'), isDeleted: false, status: { $ne: PostStatus.PUBLISHING } }, { $set: { isDeleted: true, deletedAt: new Date() } },
    );
    if (!post) {
      if (await this.posts.exists({ _id: id, isDeleted: false })) throw new ConflictException('This post is being published right now. Try again in a minute.');
      throw new NotFoundException('Post not found.');
    }
    this.audit(adminId, 'POST_DELETED_BY_ADMIN', `post:${id}`, `Status: ${post.status}`);
    return { message: 'Post removed from CreatorStack.' };
  }

  async listSubscribers(query: ListSubscribersDto) {
    const filter: Record<string, any> = { status: query.status || { $ne: 'none' } };
    if (query.planId) filter.planId = new Types.ObjectId(query.planId);
    if (query.search?.trim()) filter.userId = { $in: await this.userIds(query.search) };
    const counts = await this.subscriptions.aggregate([{ $match: { status: { $ne: 'none' } } }, { $group: { _id: '$status', count: sum(1) } }]);
    return this.page(this.subscriptions, filter, query, {
      select: '-stripeSubscriptionId', populate: [['userId', PERSON], ['planId', 'name monthlyPrice yearlyPrice currency']],
      extra: { counts: Object.fromEntries(counts.map((c) => [c._id, c.count])) },
    });
  }

  async listTransactions(query: ListTransactionsDto) {
    const filter: Record<string, any> = {};
    if (query.status) filter.status = query.status;
    if (query.search?.trim()) filter.$or = [{ number: containsText(query.search) }, { userId: { $in: await this.userIds(query.search) } }];
    const [failed, revenue] = await Promise.all([this.transactions.countDocuments({ status: 'failed' }), this.revenue(new Date(Date.now() - 30 * DAY_MS))]);
    return this.page(this.transactions, filter, query, { sort: { issuedAt: -1 }, populate: [['userId', PERSON]], extra: { failed, revenue } });
  }

  /** Everything about one customer, for the user details drawer. */
  async userDetails(id: string) {
    const userId = this.toId(id, 'User');
    const [workspaces, subscription, posts, tickets] = await Promise.all([
      this.workspaces.find({ isDeleted: false, $or: [{ ownerId: userId }, { 'members.userId': userId }] }).select('name ownerId').lean(),
      this.subscriptions.findOne({ userId }).select('-stripeSubscriptionId').populate('planId', 'name').lean(),
      this.posts.countDocuments({ userId, isDeleted: false }),
      this.tickets.countDocuments({ userId, status: { $ne: TicketStatus.CLOSED } }),
    ]);
    return { workspaces: workspaces.map((w) => ({ _id: w._id, name: w.name, isOwner: String(w.ownerId) === id })), subscription, posts, openTickets: tickets };
  }

  async userCounts() {
    const rows = await this.users.aggregate([{ $match: { isDeleted: { $ne: true } } }, { $group: { _id: '$status', count: sum(1) } }]);
    const by = Object.fromEntries(rows.map((row) => [row._id, row.count]));
    return { total: rows.reduce((total, row) => total + row.count, 0), active: by[Status.ACTIVE] || 0, suspended: by[Status.SUSPENDED] || 0, inactive: by[Status.INACTIVE] || 0 };
  }

  private toId(id: string, what: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException(`${what} not found.`);
    return new Types.ObjectId(id);
  }

  private audit(userId: string, action: string, resource: string, details: string) {
    void this.auditLog.log({ userId, action, resource, details, ipAddress: 'unknown' });
  }
}
