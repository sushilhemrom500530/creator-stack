import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Post, PostDocument, PostStatus, PostTargetStatus } from './schemas/post.schema';
import { CreatePostDto, UpdatePostDto, PostFilterDto } from './dto';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import {
  SocialAccount,
  SocialAccountDocument,
  SocialAccountStatus,
  SocialPlatform,
} from '../social-accounts/schemas/social-account.schema';
import { PublishingService } from '../publishing/publishing.service';
import {
  FACEBOOK_MAX_PHOTOS,
  FACEBOOK_MAX_POST_LENGTH,
  isFacebookVideoUrl,
} from '../../providers/social/facebook/facebook.provider';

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
  ) {}

  private async verifyWorkspaceAccess(workspaceId: string, userId: string): Promise<WorkspaceDocument> {
    const userObjectId = new Types.ObjectId(userId);
    const workspace = await this.workspaceModel.findOne({
      _id: new Types.ObjectId(workspaceId),
      $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
      isDeleted: false,
    });

    if (!workspace) {
      throw new ForbiddenException('Workspace access denied.');
    }
    return workspace;
  }

  /**
   * Validates platform specific constraints (character counts, required media).
   */
  private validatePlatformConstraints(dto: CreatePostDto) {
    for (const target of dto.targets) {
      const content = target.platformContent || dto.baseContent;
      const media = target.mediaOverrides && target.mediaOverrides.length > 0 ? target.mediaOverrides : (dto.mediaUrls || []);

      if (target.platform === SocialPlatform.X && content.length > 280) {
        throw new BadRequestException(`Content for X (Twitter) exceeds maximum limit of 280 characters (${content.length} characters).`);
      }

      if (target.platform === SocialPlatform.THREADS && content.length > 500) {
        throw new BadRequestException(`Content for Threads exceeds maximum limit of 500 characters (${content.length} characters).`);
      }

      if (target.platform === SocialPlatform.INSTAGRAM && media.length === 0) {
        throw new BadRequestException('Instagram requires at least one image or video to create a post.');
      }

      if (target.platform === SocialPlatform.FACEBOOK) {
        if (content.length > FACEBOOK_MAX_POST_LENGTH) {
          throw new BadRequestException(`Content for Facebook exceeds maximum limit of ${FACEBOOK_MAX_POST_LENGTH} characters.`);
        }
        const videos = media.filter(isFacebookVideoUrl);
        if (videos.length > 0 && media.length > 1) {
          throw new BadRequestException('Facebook posts can contain either one video or up to 10 photos, not both.');
        }
        if (media.length > FACEBOOK_MAX_PHOTOS) {
          throw new BadRequestException(`Facebook posts support up to ${FACEBOOK_MAX_PHOTOS} photos.`);
        }
      }
    }
  }

  /**
   * Ensures each target's platform matches the selected account and that the account can publish.
   */
  private validateTargetAccounts(dto: CreatePostDto, accounts: SocialAccountDocument[]) {
    for (const target of dto.targets) {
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
    await this.verifyWorkspaceAccess(dto.workspaceId, userId);

    if (!dto.targets || dto.targets.length === 0) {
      throw new BadRequestException('At least one target social account must be selected.');
    }
    dto.targets.forEach((t) => assertObjectId(t.accountId, 'account'));
    if (new Set(dto.targets.map((t) => t.accountId)).size !== dto.targets.length) {
      throw new BadRequestException('Each account can only be selected once per post.');
    }
    if (!dto.baseContent?.trim()) {
      throw new BadRequestException('Post text is required.');
    }

    this.validatePlatformConstraints(dto);

    // Verify that all target accounts belong to this workspace
    const accountIds = dto.targets.map((t) => new Types.ObjectId(t.accountId));
    const validAccounts = await this.socialAccountModel.find({
      _id: { $in: accountIds },
      workspaceId: new Types.ObjectId(dto.workspaceId),
      isDeleted: false,
    });

    if (validAccounts.length !== accountIds.length) {
      throw new BadRequestException('One or more selected social accounts do not belong to this workspace or are deleted.');
    }

    this.validateTargetAccounts(dto, validAccounts);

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

    const saved = await post.save();
    this.logger.log(`Created post [${saved._id}] with status [${status}] in workspace ${dto.workspaceId}`);

    if (dto.publishNow) {
      // Publish in the same request so the caller gets each platform's real outcome. Per-platform
      // failures are recorded on the targets; anything unexpected must not leave the post stuck.
      try {
        return await this.publishingService.publishPost(saved._id);
      } catch (err: any) {
        this.logger.error(`Direct publishing failed for post [${saved._id}]: ${err.message}`);
        return this.markPublishFailed(saved, 'Publishing could not be started. Please retry.');
      }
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
      query.baseContent = { $regex: filterDto.search, $options: 'i' };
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
        .sort({ createdAt: -1 })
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
  async findOne(id: string, userId: string): Promise<PostDocument> {
    const post = await this.postModel
      .findOne({ _id: new Types.ObjectId(id), isDeleted: false })
      .populate('targets.accountId', 'accountName username platform profilePictureUrl status')
      .populate('userId', 'name email avatar')
      .exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    await this.verifyWorkspaceAccess(post.workspaceId.toString(), userId);
    return post;
  }

  /**
   * Updates an existing draft or scheduled post.
   */
  async update(id: string, userId: string, dto: UpdatePostDto): Promise<PostDocument> {
    const post = await this.findOne(id, userId);

    if (post.status === PostStatus.PUBLISHING || post.status === PostStatus.PUBLISHED) {
      throw new BadRequestException('Cannot edit a post that is currently publishing or already published.');
    }

    if (dto.baseContent) post.baseContent = dto.baseContent;
    if (dto.mediaUrls) post.mediaUrls = dto.mediaUrls;
    if (dto.status) post.status = dto.status;
    if (dto.scheduledAt) post.scheduledAt = parseScheduleTime(dto.scheduledAt);
    if (post.status === PostStatus.SCHEDULED && !post.scheduledAt) {
      throw new BadRequestException('Choose a date and time to schedule the post.');
    }
    if (dto.tags) post.tags = dto.tags;
    if (dto.metadata) post.metadata = { ...post.metadata, ...dto.metadata };

    if (dto.targets && dto.targets.length > 0) {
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

    return post.save();
  }

  /**
   * Soft-deletes a post.
   */
  async delete(id: string, userId: string): Promise<{ message: string }> {
    const post = await this.findOne(id, userId);
    post.isDeleted = true;
    post.deletedAt = new Date();
    await post.save();

    this.logger.log(`Deleted post [${id}]`);
    return { message: 'Post deleted successfully.' };
  }

  /**
   * Summarizes post stats for the dashboard.
   */
  async getSummary(workspaceId: string, userId: string) {
    await this.verifyWorkspaceAccess(workspaceId, userId);

    const wsObjectId = new Types.ObjectId(workspaceId);

    const [total, drafts, scheduled, publishing, published, failed, awaitingShare] = await Promise.all([
      this.postModel.countDocuments({ workspaceId: wsObjectId, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.DRAFT, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.SCHEDULED, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.PUBLISHING, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.PUBLISHED, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.FAILED, isDeleted: false }),
      this.postModel.countDocuments({ workspaceId: wsObjectId, status: PostStatus.AWAITING_SHARE, isDeleted: false }),
    ]);

    return {
      total,
      drafts,
      scheduled,
      publishing,
      published,
      failed,
      awaitingShare,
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
