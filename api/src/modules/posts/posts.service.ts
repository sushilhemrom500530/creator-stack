import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Post, PostDocument, PostStatus, PostTargetStatus } from './schemas/post.schema';
import { CalendarQueryDto, CreatePostDto, UpdatePostDto, PostFilterDto, PostTargetDto } from './dto';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { assertWorkspaceCapability, hasWorkspaceCapability, WorkspaceCapability } from '../workspaces/utils/workspace-access.util';
import {
  SocialAccount,
  SocialAccountDocument,
  SocialAccountStatus,
  SocialPlatform,
} from '../social-accounts/schemas/social-account.schema';
import { PublishingService } from '../publishing/publishing.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Media, MediaDocument } from '../uploads/schemas/media.schema';
import { platformProblem } from './platform-rules';

/** A scheduled time must leave the scheduler (30s cycle) room to pick it up. */
export const MIN_SCHEDULE_LEAD_MS = 60 * 1000;
/** Upper bound for scheduling: long-lived tokens and media links are not guaranteed beyond this. */
export const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Validates a requested schedule time and returns it as a Date.
 * Throws a user-facing error when it is missing, malformed, too soon or too far ahead.
 */
export function parseScheduleTime(value: string | Date | undefined | null, now = Date.now()): Date {
  if (!value) throw new BadRequestException('Choose a date and time to schedule the post.');
  const when = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(when.getTime())) throw new BadRequestException('The scheduled time is not a valid date.');
  if (when.getTime() < now + MIN_SCHEDULE_LEAD_MS) {
    throw new BadRequestException('Choose a time at least 1 minute in the future.');
  }
  if (when.getTime() > now + MAX_SCHEDULE_AHEAD_MS) {
    throw new BadRequestException('Posts can be scheduled up to 1 year ahead.');
  }
  return when;
}

const CHANGED_MEANWHILE = 'This post was changed at the same time. Reload it and try again.';

function assertObjectId(value: string, label: string): void {
  if (!Types.ObjectId.isValid(value)) throw new BadRequestException(`Invalid ${label}.`);
}

@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);

  constructor(
    @InjectModel(Post.name) private readonly postModel: Model<PostDocument>,
    @InjectModel(Workspace.name) private readonly workspaceModel: Model<WorkspaceDocument>,
    @InjectModel(SocialAccount.name) private readonly socialAccountModel: Model<SocialAccountDocument>,
    @Inject(forwardRef(() => PublishingService))
    private readonly publishingService: PublishingService,
    private readonly notifications: NotificationsService,
    @InjectModel(Media.name) private readonly mediaModel: Model<MediaDocument>,
  ) {}

  // ───────────────────────────── Approval ─────────────────────────────

  private needsApproval(workspace: WorkspaceDocument, userId: string): boolean {
    return workspace.settings?.requireApproval === true && !hasWorkspaceCapability(workspace, userId, 'approve');
  }

  private requestApproval(post: PostDocument, userId: string, publishNow: boolean) {
    post.status = PostStatus.PENDING_APPROVAL;
    post.approval = { state: 'pending', publishNow, requestedBy: new Types.ObjectId(userId), requestedAt: new Date() };
  }

  private approvedBy(userId: string, previous?: PostDocument['approval']): PostDocument['approval'] {
    return { ...previous, state: 'approved', decidedBy: new Types.ObjectId(userId), decidedAt: new Date() };
  }

  /** Saves only if nobody else (another person, or the publisher) changed the post since it was read. */
  private async saveUnchanged(post: PostDocument, version: Date): Promise<PostDocument> {
    post.$where = { updatedAt: version };
    try {
      return await post.save();
    } catch (error) {
      if (error instanceof Error && error.name === 'DocumentNotFoundError') throw new ConflictException(CHANGED_MEANWHILE);
      throw error;
    } finally {
      post.$where = undefined as never;
    }
  }

  /** A notification problem must never undo or hide what happened to the post. */
  private async notify(userIds: string[], post: PostDocument, title: string, message: string, type: 'info' | 'success' | 'warning') {
    await Promise.all(userIds.map((userId) => this.notifications.sendNotification({
      userId, workspaceId: post.workspaceId.toString(), title, message, type, category: 'publishing', eventType: 'approval',
      platforms: [...new Set(post.targets.map((t) => t.platform))], link: `/user/posts/view/${post._id}`,
    }).catch((error: Error) => this.logger.warn(`Approval notification failed: ${error.message}`))));
  }

  private async notifyReviewers(workspace: WorkspaceDocument, post: PostDocument, userId: string) {
    const people = new Set([String(workspace.ownerId), ...workspace.members.map((m) => String(m.userId))]);
    const reviewers = [...people].filter((id) => id !== userId && hasWorkspaceCapability(workspace, id, 'approve'));
    await this.notify(reviewers, post, 'A post needs your approval', `"${post.baseContent.slice(0, 80)}" is waiting for review in ${workspace.name}.`, 'info');
  }

  /**
   * Called before publishing by hand. Returns the version (`updatedAt`) that may go out now, or null when the
   * post was sent to the reviewers. Publishing that exact version means a later edit cannot slip through.
   * A post that was approved and not edited since may be published or retried freely.
   */
  async readyToPublish(id: string, userId: string): Promise<Date | null> {
    const post = await this.findOne(id, userId, 'content');
    if (post.status === PostStatus.ARCHIVED) throw new BadRequestException('This post is archived. Move it back to drafts first.');
    const version: Date = post.get('updatedAt');
    const workspace = await this.verifyWorkspaceAccess(post.workspaceId.toString(), userId, 'content');
    if (!this.needsApproval(workspace, userId)) {
      if (post.status === PostStatus.PENDING_APPROVAL) {
        const approved = await this.postModel.findOneAndUpdate(
          { _id: post._id, status: PostStatus.PENDING_APPROVAL, updatedAt: version },
          { $set: { approval: this.approvedBy(userId, post.approval) } },
          { returnDocument: 'after' },
        );
        if (!approved) throw new ConflictException(CHANGED_MEANWHILE);
        return approved.get('updatedAt');
      }
      return version;
    }
    if (post.approval?.state === 'approved') return version;
    if (post.status === PostStatus.PENDING_APPROVAL) throw new BadRequestException('This post is already waiting for approval.');
    if ([PostStatus.PUBLISHING, PostStatus.PUBLISHED].includes(post.status)) return version; // The publisher explains why it cannot go out.
    this.requestApproval(post, userId, true);
    await this.saveUnchanged(post, version);
    await this.notifyReviewers(workspace, post, userId);
    return null;
  }

  /**
   * `version` is the `updatedAt` the reviewer saw: a post edited in the meantime is not approved unseen.
   */
  private async decide(id: string, userId: string, version: string, update: (post: PostDocument) => Record<string, unknown>): Promise<PostDocument> {
    const post = await this.findOne(id, userId, 'approve');
    if (post.status !== PostStatus.PENDING_APPROVAL) throw new ConflictException('This post is no longer waiting for approval.');
    const decided = await this.postModel.findOneAndUpdate(
      { _id: post._id, status: PostStatus.PENDING_APPROVAL, updatedAt: new Date(version) },
      { $set: update(post) },
      { returnDocument: 'after' },
    );
    if (!decided) throw new ConflictException('This post was changed while you were reviewing it. Read the new version, then decide.');
    return decided;
  }

  async approve(id: string, userId: string, version: string, publishNow = false): Promise<PostDocument> {
    let now = false;
    const post = await this.decide(id, userId, version, (pending) => {
      now = publishNow || !!pending.approval?.publishNow || !pending.scheduledAt;
      if (!now && pending.scheduledAt!.getTime() < Date.now()) {
        throw new BadRequestException('The planned time has passed. Publish it now, or send it back for a new time.');
      }
      return { status: now ? PostStatus.PUBLISHING : PostStatus.SCHEDULED, approval: this.approvedBy(userId, pending.approval) };
    });
    const author = [post.userId.toString()].filter((author) => author !== userId);
    await this.notify(author, post, 'Your post was approved', now ? 'It is being published now.' : 'It will be published at the planned time.', 'success');
    return now ? this.publishOrFail(post) : post;
  }

  async reject(id: string, userId: string, version: string, note: string): Promise<PostDocument> {
    const post = await this.decide(id, userId, version, (pending) => ({
      status: PostStatus.DRAFT,
      approval: { ...pending.approval, state: 'rejected', note, decidedBy: new Types.ObjectId(userId), decidedAt: new Date() },
    }));
    await this.notify([post.userId.toString()].filter((author) => author !== userId), post, 'Your post needs changes', note, 'warning');
    return post;
  }

  /** Per-platform failures are recorded on the targets; anything unexpected must not leave the post stuck. */
  private async publishOrFail(post: PostDocument): Promise<PostDocument> {
    try {
      return await this.publishingService.publishPost(post._id, { claimed: true });
    } catch (err: any) {
      this.logger.error(`Direct publishing failed for post [${post._id}]: ${err.message}`);
      return this.markPublishFailed(post, 'Publishing could not be started. Please retry.');
    }
  }

  private async verifyWorkspaceAccess(workspaceId: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<WorkspaceDocument> {
    const userObjectId = new Types.ObjectId(userId);
    const workspace = await this.workspaceModel.findOne({
      _id: new Types.ObjectId(workspaceId),
      $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
      isDeleted: false,
    });

    if (!workspace) {
      throw new ForbiddenException('Workspace access denied.');
    }
    assertWorkspaceCapability(workspace, userId, capability);
    return workspace;
  }

  async calendar(userId: string, dto: CalendarQueryDto) {
    assertObjectId(dto.workspaceId, 'workspace');
    if (dto.after) assertObjectId(dto.after, 'calendar cursor');
    if (dto.accountId) assertObjectId(dto.accountId, 'account');
    const start = new Date(dto.start);
    const end = new Date(dto.end);
    const duration = end.getTime() - start.getTime();
    // A six-week calendar grid can cross a daylight-saving change.
    if (!Number.isFinite(duration) || duration <= 0 || duration > 43 * 86_400_000) {
      throw new BadRequestException('Choose a calendar range of up to six weeks.');
    }
    await this.verifyWorkspaceAccess(dto.workspaceId, userId);
    if (dto.accountId && !await this.socialAccountModel.exists({
      _id: new Types.ObjectId(dto.accountId),
      workspaceId: new Types.ObjectId(dto.workspaceId),
      isDeleted: false,
    })) {
      throw new NotFoundException('Connected account not found.');
    }
    const scoped = Boolean(dto.accountId || dto.platform);
    const categoryAccounts = dto.platform && !dto.accountId
      ? await this.socialAccountModel.find({ workspaceId: new Types.ObjectId(dto.workspaceId), platform: dto.platform, isDeleted: false }).select('_id').lean()
      : null;
    const categoryIds = categoryAccounts?.map((account) => account._id);
    const targetMatch = {
      ...(dto.accountId ? { accountId: new Types.ObjectId(dto.accountId) } : {}),
      ...(categoryIds ? { accountId: { $in: categoryIds } } : {}),
      ...(dto.platform ? { platform: dto.platform } : {}),
    };
    const range = { $gte: start, $lt: end };
    const pageSize = 100;
    const entries = await this.postModel.aggregate([
      { $match: {
        workspaceId: new Types.ObjectId(dto.workspaceId),
        isDeleted: false,
        ...(dto.after ? { _id: { $gt: new Types.ObjectId(dto.after) } } : {}),
        ...(scoped ? { targets: { $elemMatch: targetMatch } } : {}),
        $or: [{ scheduledAt: range }, { publishedAt: range }, { createdAt: range },
          ...(scoped ? [{ targets: { $elemMatch: { ...targetMatch, publishedAt: range } } }] : [])],
      } },
      // Scope before deriving any display fields. Account and platform must match the same target.
      ...(scoped ? [
        { $set: { targets: { $filter: { input: '$targets', as: 'target', cond: { $and: [
          ...(dto.accountId ? [{ $eq: ['$$target.accountId', new Types.ObjectId(dto.accountId)] }] : []),
          ...(categoryIds ? [{ $in: ['$$target.accountId', categoryIds] }] : []),
          ...(dto.platform ? [{ $eq: ['$$target.platform', dto.platform] }] : []),
        ] } } } } },
        { $set: {
          status: { $switch: { branches: [
            { case: { $in: ['$status', [PostStatus.DRAFT, PostStatus.PENDING_APPROVAL, PostStatus.ARCHIVED]] }, then: '$status' },
            { case: { $setEquals: ['$targets.status', [PostTargetStatus.PUBLISHED]] }, then: PostStatus.PUBLISHED },
            { case: { $in: [PostTargetStatus.PROCESSING, '$targets.status'] }, then: PostStatus.PUBLISHING },
            { case: { $in: [PostTargetStatus.PENDING, '$targets.status'] }, then: { $cond: [
              { $eq: ['$status', PostStatus.SCHEDULED] }, PostStatus.SCHEDULED, PostStatus.PUBLISHING,
            ] } },
            { case: { $in: [PostTargetStatus.PUBLISHED, '$targets.status'] }, then: PostStatus.PARTIALLY_PUBLISHED },
            { case: { $in: [PostTargetStatus.FAILED, '$targets.status'] }, then: PostStatus.FAILED },
            { case: { $in: [PostTargetStatus.AWAITING_SHARE, '$targets.status'] }, then: PostStatus.AWAITING_SHARE },
          ], default: PostStatus.ARCHIVED } },
          // Never borrow another account's publication time, even for legacy targets without a date.
          publishedAt: { $max: { $map: { input: { $filter: {
            input: '$targets', as: 'target', cond: { $eq: ['$$target.status', PostTargetStatus.PUBLISHED] },
          } }, as: 'target', in: '$$target.publishedAt' } } },
        } },
      ] : []),
      { $addFields: { calendarAt: { $cond: [
        { $eq: ['$status', PostStatus.DRAFT] }, '$createdAt',
        { $ifNull: ['$publishedAt', { $ifNull: ['$scheduledAt', '$createdAt'] }] },
      ] } } },
      { $match: { calendarAt: range } },
      { $sort: { _id: 1 } },
      { $limit: pageSize + 1 },
      { $project: {
        calendarAt: 1, status: 1, userId: 1,
        preview: { $substrCP: [dto.accountId ? { $let: {
          vars: { content: { $ifNull: [{ $arrayElemAt: ['$targets.platformContent', 0] }, ''] } },
          in: { $cond: [{ $ne: ['$$content', ''] }, '$$content', { $ifNull: ['$baseContent', ''] }] },
        } } : { $ifNull: ['$baseContent', ''] }, 0, 180] },
        platforms: { $setUnion: [{ $ifNull: ['$targets.platform', []] }, []] },
        accountIds: { $setUnion: [{ $ifNull: ['$targets.accountId', []] }, []] },
        isMine: { $eq: ['$userId', new Types.ObjectId(userId)] },
      } },
    ]);
    const more = entries.length > pageSize;
    if (more) entries.pop();
    await this.postModel.populate(entries, { path: 'userId', select: 'name' });
    return { entries, nextCursor: more ? entries[entries.length - 1]._id.toString() : null };
  }

  /** Platform rules apply once a post is meant to go out; a draft may still be incomplete. */
  private assertPublishable(targets: PostTargetDto[], baseContent: string, mediaUrls: string[]) {
    for (const target of targets) {
      const problem = platformProblem(
        target.platform,
        target.platformContent || baseContent,
        target.mediaOverrides?.length ? target.mediaOverrides : mediaUrls,
        target.options,
      );
      if (problem) throw new BadRequestException(problem);
    }
  }

  /**
   * Media must be files of this workspace's library. Any other address could show reviewers one picture and
   * publish another. `known` are addresses the post already had.
   */
  private async assertLibraryMedia(workspaceId: Types.ObjectId, mediaUrls: string[] = [], targets: PostTargetDto[] = [], known: string[] = []) {
    const wanted = new Set([...mediaUrls, ...targets.flatMap((t) => t.mediaOverrides || [])]);
    known.forEach((url) => wanted.delete(url));
    if (!wanted.size) return;
    const urls = [...wanted];
    const files = await this.mediaModel.find({ workspaceId, isDeleted: false, $or: [{ url: { $in: urls } }, { secureUrl: { $in: urls } }] }).select('url secureUrl').lean();
    for (const file of files) { wanted.delete(file.url); wanted.delete(file.secureUrl); }
    if (wanted.size) throw new BadRequestException('Media must come from your media library. Upload the file, then try again.');
  }

  /** Every selected account must be unique, belong to the workspace and be able to publish. */
  private async assertTargetAccounts(workspaceId: Types.ObjectId, targets: PostTargetDto[]) {
    if (!targets?.length) throw new BadRequestException('At least one target social account must be selected.');
    targets.forEach((t) => assertObjectId(t.accountId, 'account'));
    if (new Set(targets.map((t) => t.accountId)).size !== targets.length) {
      throw new BadRequestException('Each account can only be selected once per post.');
    }
    const accounts = await this.socialAccountModel.find({
      _id: { $in: targets.map((t) => new Types.ObjectId(t.accountId)) }, workspaceId, isDeleted: false,
    });
    if (accounts.length !== targets.length) {
      throw new BadRequestException('One or more selected social accounts do not belong to this workspace or are deleted.');
    }
    this.validateTargetAccounts(targets, accounts);
  }

  /**
   * Ensures each target's platform matches the selected account and that the account can publish.
   */
  private validateTargetAccounts(targets: PostTargetDto[], accounts: SocialAccountDocument[]) {
    for (const target of targets) {
      const account = accounts.find((a) => a._id.toString() === target.accountId);
      if (!account) continue;

      if (account.platform !== target.platform) {
        throw new BadRequestException(
          `Selected account "${account.accountName}" is a ${account.platform} account, not ${target.platform}.`,
        );
      }

      if (account.status === SocialAccountStatus.NEEDS_REAUTH || account.status === SocialAccountStatus.REVOKED) {
        throw new BadRequestException(
          `Your ${account.platform} account "${account.accountName}" needs to be reconnected before you can post to it.`,
        );
      }
    }
  }

  /**
   * Creates a new Post (Draft, Scheduled, or Direct Publishing Queue).
   */
  async create(userId: string, dto: CreatePostDto): Promise<PostDocument> {
    assertObjectId(dto.workspaceId, 'workspace');
    const workspace = await this.verifyWorkspaceAccess(dto.workspaceId, userId, 'content');

    if (!dto.baseContent?.trim()) {
      throw new BadRequestException('Post text is required.');
    }
    await this.assertTargetAccounts(new Types.ObjectId(dto.workspaceId), dto.targets);
    await this.assertLibraryMedia(new Types.ObjectId(dto.workspaceId), dto.mediaUrls, dto.targets);

    // Determine Post Status: publish now, schedule, or draft (the default). Never ambiguous.
    if (dto.publishNow && dto.scheduledAt) {
      throw new BadRequestException('Choose either "Publish now" or a scheduled time, not both.');
    }
    let status: PostStatus;
    let scheduledAt: Date | null = null;
    if (dto.publishNow) {
      status = PostStatus.PUBLISHING;
    } else if (dto.scheduledAt || dto.status === PostStatus.SCHEDULED) {
      scheduledAt = parseScheduleTime(dto.scheduledAt);
      status = PostStatus.SCHEDULED;
    } else if (!dto.status || dto.status === PostStatus.DRAFT) {
      status = PostStatus.DRAFT;
    } else {
      throw new BadRequestException('New posts can only be drafts, scheduled, or published now.');
    }

    if (status !== PostStatus.DRAFT) this.assertPublishable(dto.targets, dto.baseContent, dto.mediaUrls || []);

    const postTargets = dto.targets.map((t) => ({
      accountId: new Types.ObjectId(t.accountId),
      platform: t.platform,
      platformContent: t.platformContent,
      mediaOverrides: t.mediaOverrides || [],
      options: t.options || {},
      status: PostTargetStatus.PENDING,
      retryCount: 0,
    }));

    const post = new this.postModel({
      workspaceId: new Types.ObjectId(dto.workspaceId),
      userId: new Types.ObjectId(userId),
      baseContent: dto.baseContent,
      mediaUrls: dto.mediaUrls || [],
      targets: postTargets,
      status,
      scheduledAt,
      tags: dto.tags || [],
      metadata: dto.metadata || {},
    });

    const review = status !== PostStatus.DRAFT && this.needsApproval(workspace, userId);
    if (review) this.requestApproval(post, userId, !!dto.publishNow);
    else if (status !== PostStatus.DRAFT && workspace.settings?.requireApproval) post.approval = this.approvedBy(userId);

    const saved = await post.save();
    this.logger.log(`Created post [${saved._id}] with status [${saved.status}] in workspace ${dto.workspaceId}`);
    if (review) {
      await this.notifyReviewers(workspace, saved, userId);
      return saved;
    }

    if (dto.publishNow) {
      // Publish in the same request so the caller gets each platform's real outcome.
      return this.publishOrFail(saved);
    }

    return saved;
  }

  /** Records an unexpected publishing failure on every unfinished target so the post can be retried. */
  private async markPublishFailed(post: PostDocument, reason: string): Promise<PostDocument> {
    for (const target of post.targets) {
      if (target.status === PostTargetStatus.PUBLISHED || target.status === PostTargetStatus.AWAITING_SHARE) continue;
      target.status = PostTargetStatus.FAILED;
      target.errorMessage = reason;
    }
    post.status = post.targets.some((t) => t.status === PostTargetStatus.PUBLISHED)
      ? PostStatus.PARTIALLY_PUBLISHED
      : PostStatus.FAILED;
    post.markModified('targets');
    return post.save();
  }

  /**
   * Retrieves paginated posts with filters for the active workspace.
   */
  async findAll(userId: string, filterDto: PostFilterDto) {
    await this.verifyWorkspaceAccess(filterDto.workspaceId, userId);

    const query: Record<string, any> = {
      workspaceId: new Types.ObjectId(filterDto.workspaceId),
      isDeleted: false,
    };

    if (filterDto.status) {
      query.status = filterDto.status;
    }

    if (filterDto.platform) {
      query['targets.platform'] = filterDto.platform;
    }

    if (filterDto.search) {
      query.baseContent = { $regex: filterDto.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    if (filterDto.startDate || filterDto.endDate) {
      query.createdAt = {};
      if (filterDto.startDate) query.createdAt.$gte = new Date(filterDto.startDate);
      if (filterDto.endDate) query.createdAt.$lte = new Date(filterDto.endDate);
    }

    const page = filterDto.page || 1;
    const limit = filterDto.limit || 20;
    const skip = (page - 1) * limit;

    const [posts, total] = await Promise.all([
      this.postModel
        .find(query)
        .populate('targets.accountId', 'accountName username platform profilePictureUrl status')
        .populate('userId', 'name email avatar')
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.postModel.countDocuments(query),
    ]);

    return {
      data: posts,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieves single post details by ID.
   */
  async findOne(id: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<PostDocument> {
    assertObjectId(id, 'post id');
    const post = await this.postModel
      .findOne({ _id: new Types.ObjectId(id), isDeleted: false })
      .populate('targets.accountId', 'accountName username platform profilePictureUrl status')
      .populate('userId', 'name email avatar')
      .exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    await this.verifyWorkspaceAccess(post.workspaceId.toString(), userId, capability);
    return post;
  }

  /**
   * Updates an existing draft or scheduled post.
   */
  async update(id: string, userId: string, dto: UpdatePostDto): Promise<PostDocument> {
    const post = await this.findOne(id, userId, 'content');
    const version: Date = post.get('updatedAt');

    if (post.status === PostStatus.PUBLISHING || post.status === PostStatus.PUBLISHED) {
      throw new BadRequestException('Cannot edit a post that is currently publishing or already published.');
    }

    // Publishing outcomes are recorded by the publisher, never set by hand.
    if (dto.status && ![PostStatus.DRAFT, PostStatus.SCHEDULED, PostStatus.ARCHIVED].includes(dto.status)) {
      throw new BadRequestException('A post can only be saved as a draft, scheduled or archived.');
    }
    const sentSomewhere = post.targets.some((t) => t.status === PostTargetStatus.PUBLISHED);
    if (sentSomewhere && (dto.targets || dto.status || dto.scheduledAt)) {
      throw new BadRequestException('Part of this post is already published, so its accounts and schedule cannot change. Retry the failed accounts instead.');
    }
    await this.assertLibraryMedia(post.workspaceId, dto.mediaUrls, dto.targets, [...post.mediaUrls, ...post.targets.flatMap((t) => t.mediaOverrides || [])]);
    if (dto.baseContent) post.baseContent = dto.baseContent;
    if (dto.mediaUrls) post.mediaUrls = dto.mediaUrls;
    if (dto.status) post.status = dto.status;
    if (dto.scheduledAt) post.scheduledAt = parseScheduleTime(dto.scheduledAt);
    if (post.status === PostStatus.SCHEDULED && !post.scheduledAt) {
      throw new BadRequestException('Choose a date and time to schedule the post.');
    }
    if (dto.tags) post.tags = dto.tags;
    if (dto.metadata) post.metadata = { ...post.metadata, ...dto.metadata };

    if (dto.targets) {
      await this.assertTargetAccounts(post.workspaceId, dto.targets);
      post.targets = dto.targets.map((t) => ({
        accountId: new Types.ObjectId(t.accountId),
        platform: t.platform,
        platformContent: t.platformContent,
        mediaOverrides: t.mediaOverrides || [],
        options: t.options || {},
        status: PostTargetStatus.PENDING,
        retryCount: 0,
      }));
    }

    const workspace = await this.verifyWorkspaceAccess(post.workspaceId.toString(), userId, 'content');
    const wasPending = post.approval?.state === 'pending';
    if (this.needsApproval(workspace, userId)) {
      if (post.status === PostStatus.SCHEDULED) this.requestApproval(post, userId, false);
      else if (post.status === PostStatus.PENDING_APPROVAL) this.requestApproval(post, userId, !!post.approval?.publishNow && !dto.scheduledAt);
      else if (post.approval?.state !== 'rejected') post.approval = null;
    } else if (post.status === PostStatus.SCHEDULED) {
      post.approval = workspace.settings?.requireApproval || wasPending ? this.approvedBy(userId, post.approval) : post.approval;
    } else if (post.status === PostStatus.PENDING_APPROVAL) {
      if (dto.scheduledAt && post.approval) post.approval = { ...post.approval, publishNow: false };
    } else if (wasPending) {
      post.approval = null;
    }

    if (post.status === PostStatus.SCHEDULED || post.status === PostStatus.PENDING_APPROVAL) {
      this.assertPublishable(post.targets.map((t) => ({ accountId: String(t.accountId), platform: t.platform, platformContent: t.platformContent, mediaOverrides: t.mediaOverrides, options: t.options })), post.baseContent, post.mediaUrls);
    }

    const saved = await this.saveUnchanged(post, version);
    if (saved.status === PostStatus.PENDING_APPROVAL && !wasPending) await this.notifyReviewers(workspace, saved, userId);
    return saved;
  }

  /**
   * Soft-deletes a post.
   */
  async delete(id: string, userId: string): Promise<{ message: string }> {
    const post = await this.findOne(id, userId, 'content');
    post.isDeleted = true;
    post.deletedAt = new Date();
    await post.save();

    this.logger.log(`Deleted post [${id}]`);
    return { message: 'Post deleted successfully.' };
  }

  /**
   * Summarizes post stats for the dashboard.
   */
  async getSummary(workspaceId: string, userId: string, platform?: SocialPlatform) {
    await this.verifyWorkspaceAccess(workspaceId, userId);

    const wsObjectId = new Types.ObjectId(workspaceId);

    const counts = await this.postModel.aggregate<{ _id: PostStatus; count: number }>([
      { $match: { workspaceId: wsObjectId, isDeleted: false, ...(platform ? { 'targets.platform': platform } : {}) } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const byStatus = new Map(counts.map((row) => [row._id, row.count]));
    return {
      total: counts.reduce((sum, row) => sum + row.count, 0),
      drafts: byStatus.get(PostStatus.DRAFT) ?? 0,
      pendingApproval: byStatus.get(PostStatus.PENDING_APPROVAL) ?? 0,
      scheduled: byStatus.get(PostStatus.SCHEDULED) ?? 0,
      publishing: byStatus.get(PostStatus.PUBLISHING) ?? 0,
      published: byStatus.get(PostStatus.PUBLISHED) ?? 0,
      failed: byStatus.get(PostStatus.FAILED) ?? 0,
      awaitingShare: byStatus.get(PostStatus.AWAITING_SHARE) ?? 0,
      partiallyPublished: byStatus.get(PostStatus.PARTIALLY_PUBLISHED) ?? 0,
    };
  }

  /**
   * Updates target execution status (used by Publishing Workers).
   */
  async updateTargetStatus(
    postId: string,
    accountId: string,
    update: {
      status: PostTargetStatus;
      externalPostId?: string;
      externalPostUrl?: string;
      errorMessage?: string;
    },
  ): Promise<PostDocument> {
    const post = await this.postModel.findById(postId);
    if (!post) throw new NotFoundException('Post not found');

    const target = post.targets.find((t) => t.accountId.toString() === accountId);
    if (target) {
      target.status = update.status;
      if (update.externalPostId) target.externalPostId = update.externalPostId;
      if (update.externalPostUrl) target.externalPostUrl = update.externalPostUrl;
      if (update.errorMessage) target.errorMessage = update.errorMessage;
      if (update.status === PostTargetStatus.PUBLISHED) target.publishedAt = new Date();
    }

    // Determine overall post status
    const allPublished = post.targets.every((t) => t.status === PostTargetStatus.PUBLISHED);
    const anyFailed = post.targets.some((t) => t.status === PostTargetStatus.FAILED);
    const anyPublished = post.targets.some((t) => t.status === PostTargetStatus.PUBLISHED);

    if (allPublished) {
      post.status = PostStatus.PUBLISHED;
      post.publishedAt = new Date();
    } else if (anyFailed && anyPublished) {
      post.status = PostStatus.PARTIALLY_PUBLISHED;
    } else if (anyFailed) {
      post.status = PostStatus.FAILED;
    }

    return post.save();
  }
}
