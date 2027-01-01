import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Post, PostDocument, PostStatus, PostTargetStatus } from '../posts/schemas/post.schema';
import { SocialAccountsService } from '../social-accounts/social-accounts.service';
import { SocialAccountStatus, SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import {
  isFacebookProfileConnection,
} from '../../providers/social/facebook/facebook.provider';
import { SocialProviderFactory } from '../../providers/social/social-provider.factory';
import { SocialAccountContext, PublishPostInput } from '../../providers/social/social-provider.types';
import { createLimiter } from '../../common/utils/limiter.util';
import { NotificationsService } from '../notifications/notifications.service';

/** Account states in which publishing cannot succeed until the user reconnects. */
const BLOCKED_ACCOUNT_STATUSES = new Set<string>([SocialAccountStatus.NEEDS_REAUTH, SocialAccountStatus.REVOKED]);

@Injectable()
export class PublishingService {
  private readonly logger = new Logger(PublishingService.name);

  /** Providers hold photos and videos in memory while sending them on. */
  private readonly withMediaMemory = createLimiter(4);

  constructor(
    @InjectModel(Post.name) private readonly postModel: Model<PostDocument>,
    private readonly socialAccountsService: SocialAccountsService,
    private readonly socialProviderFactory: SocialProviderFactory,
    private readonly notificationsService: NotificationsService,
  ) { }

  /**
   * Core multi-platform publishing engine.
   * Dispatches post across all targeted social networks in parallel with isolated error handling.
   * Targets that are already published are never re-sent (avoids duplicate posts on retries).
   * `claimed`: the caller already moved the post to PUBLISHING itself. `version`: the `updatedAt` that was checked.
   */
  async publishPost(postId: string | Types.ObjectId, { claimed = false, version }: { claimed?: boolean; version?: Date } = {}): Promise<PostDocument> {
    if (!claimed) await this.claim(postId.toString(), version ? { updatedAt: version } : {});
    return this.dispatchPost(postId.toString());
  }

  /**
   * Moves a post to PUBLISHING in one database step, so of several people, tabs or servers only one sends it.
   * Returns the status it had before.
   */
  private async claim(postId: string, conditions: Record<string, unknown>): Promise<PostStatus> {
    const _id = new Types.ObjectId(postId);
    const before = await this.postModel.findOneAndUpdate(
      { _id, isDeleted: false, status: { $nin: [PostStatus.PUBLISHING, PostStatus.PUBLISHED, PostStatus.ARCHIVED] }, ...conditions },
      { $set: { status: PostStatus.PUBLISHING } },
      { returnDocument: 'before' },
    );
    if (before) return before.status;

    const post = await this.postModel.findOne({ _id, isDeleted: false }).select('status').lean();
    if (!post) throw new NotFoundException('Post not found.');
    if (post.status === PostStatus.PUBLISHED) throw new BadRequestException('This post has already been published.');
    if (post.status === PostStatus.ARCHIVED) throw new BadRequestException('This post is archived. Move it back to drafts first.');
    if (post.status === PostStatus.PUBLISHING) throw new ConflictException('This post is already being published. Please wait a moment.');
    throw new ConflictException('This post was changed at the same time. Reload it and try again.');
  }

  private async dispatchPost(postId: string): Promise<PostDocument> {
    const post = await this.postModel
      .findOne({ _id: new Types.ObjectId(postId), isDeleted: false })
      .populate('targets.accountId');

    if (!post) {
      throw new NotFoundException(`Post [${postId}] not found for publishing.`);
    }

    const pendingTargets = post.targets.filter((t) => t.status !== PostTargetStatus.PUBLISHED);

    this.logger.log(`Starting multi-platform publishing for post [${postId}] across ${pendingTargets.length} targets.`);

    // Execute publishing across all platforms in parallel
    await Promise.allSettled(pendingTargets.map((target) => this.publishToTarget(post, target)));

    this.applyAggregateStatus(post);

    const saved = await post.save();
    this.logger.log(`Completed publishing for post [${postId}]. Final status: [${saved.status}]`);

    await this.notifyOutcome(saved);

    return saved;
  }

  private applyAggregateStatus(post: PostDocument): void {
    const allPublished = post.targets.every((t) => t.status === PostTargetStatus.PUBLISHED);
    const anyPublished = post.targets.some((t) => t.status === PostTargetStatus.PUBLISHED);
    const anyFailed = post.targets.some((t) => t.status === PostTargetStatus.FAILED);
    const anyAwaiting = post.targets.some((t) => t.status === PostTargetStatus.AWAITING_SHARE);

    if (allPublished) {
      post.status = PostStatus.PUBLISHED;
      post.publishedAt = post.publishedAt || new Date();
    } else if (anyFailed && (anyPublished || anyAwaiting)) {
      post.status = PostStatus.PARTIALLY_PUBLISHED;
    } else if (anyFailed) {
      post.status = PostStatus.FAILED;
    } else if (anyAwaiting) {
      // Automatic targets are done; the rest is waiting for the user to share.
      post.status = PostStatus.AWAITING_SHARE;
    }
  }

  private async notifyOutcome(post: PostDocument): Promise<void> {
    const link = `/user/posts/view/${post._id}`;
    const awaiting = post.targets.filter((t) => t.status === PostTargetStatus.AWAITING_SHARE);
    try {
      // Assisted publishing reminder (also fires for scheduled posts at their scheduled time).
      if (awaiting.length > 0) {
        await this.notificationsService.sendNotification({
          userId: post.userId.toString(),
          workspaceId: post.workspaceId.toString(),
          title: 'Ready to share on Facebook 📣',
          message: 'Your post is prepared. Click to open it and share it to your Facebook account in one step.',
          type: 'info',
          category: 'publishing',
          platforms: ['facebook'],
          eventType: 'share_required',
          accountIds: awaiting.flatMap((t) => t.accountId ? [t.accountId._id.toString()] : []),
          // Opens the Posts page with this post's Share dialog already open.
          link: `/user/posts?share=${post._id}`,
        });
      }
      if (post.status === PostStatus.PUBLISHED) {
        const platforms = Array.from(new Set(post.targets.map((t) => t.platform))).join(', ');
        await this.notificationsService.sendNotification({
          userId: post.userId.toString(),
          workspaceId: post.workspaceId.toString(),
          title: 'Post Published Successfully 🚀',
          message: `Your post was published to ${platforms}.`,
          type: 'success',
          category: 'publishing',
          platforms: Array.from(new Set(post.targets.map((t) => t.platform))),
          eventType: 'published',
          accountIds: post.targets.flatMap((t) => t.accountId ? [t.accountId._id.toString()] : []),
          link,
        });
      } else if (post.status === PostStatus.PARTIALLY_PUBLISHED || post.status === PostStatus.FAILED) {
        const failed = post.targets.filter((t) => t.status === PostTargetStatus.FAILED);
        const detail = failed.map((t) => `${t.platform}: ${t.errorMessage || 'unknown error'}`).join(' | ');
        await this.notificationsService.sendNotification({
          userId: post.userId.toString(),
          workspaceId: post.workspaceId.toString(),
          title: 'Post Publishing Issues ⚠️',
          message: `Publishing failed for ${failed.length} platform(s). ${detail}`.slice(0, 1000),
          type: 'warning',
          category: 'publishing',
          platforms: Array.from(new Set(failed.map((t) => t.platform))),
          eventType: 'publish_failed',
          accountIds: failed.flatMap((t) => t.accountId ? [t.accountId._id.toString()] : []),
          link,
        });
      }
    } catch (err: any) {
      this.logger.warn(`Failed to dispatch notification: ${err.message}`);
    }
  }

  /**
   * Publishes post to a single isolated social account target.
   */
  private async publishToTarget(post: PostDocument, target: any): Promise<void> {
    target.status = PostTargetStatus.PROCESSING;

    try {
      const accountId = target.accountId._id ? target.accountId._id.toString() : target.accountId.toString();
      const platform = target.platform;

      if (!this.socialProviderFactory.hasProvider(platform)) {
        throw new Error(`Social provider for '${platform}' is not configured.`);
      }

      // 1. Retrieve decrypted tokens
      const { accessToken, refreshToken } = await this.socialAccountsService.getDecryptedTokens(accountId);
      const accountDoc = target.accountId.platformAccountId ? target.accountId : await this.socialAccountsService.findOne(accountId, post.userId.toString());

      if (BLOCKED_ACCOUNT_STATUSES.has(accountDoc.status)) {
        throw new Error(
          `Your ${platform} account "${accountDoc.accountName}" needs to be reconnected before posting. Go to Connected Accounts and reconnect it.`,
        );
      }

      // Facebook personal accounts can't be posted to by apps: hand this target to the user
      // (assisted sharing through Facebook's own Share dialog) instead of calling the API.
      if (platform === SocialPlatform.FACEBOOK && isFacebookProfileConnection(accountDoc.metadata)) {
        target.status = PostTargetStatus.AWAITING_SHARE;
        target.errorMessage = null;
        this.logger.log(`Target [${platform}:${accountId}] is a personal account: awaiting user share.`);
        return;
      }

      // 2. Build account execution context
      const context: SocialAccountContext = {
        accountId,
        workspaceId: post.workspaceId.toString(),
        userId: post.userId.toString(),
        platform,
        platformAccountId: accountDoc.platformAccountId,
        accessToken,
        refreshToken,
        metadata: accountDoc.metadata,
      };

      // 3. Prepare tailored content
      const content = target.platformContent || post.baseContent;
      const mediaUrls = target.mediaOverrides && target.mediaOverrides.length > 0 ? target.mediaOverrides : post.mediaUrls;

      const publishInput: PublishPostInput = {
        content,
        mediaUrls,
        linkUrl: target.options?.linkUrl,
        options: target.options,
      };

      // 4. Dispatch to platform provider
      const provider = this.socialProviderFactory.getProvider(platform);
      const send = () => provider.publishPost(context, publishInput);
      const result = await (mediaUrls?.length ? this.withMediaMemory(send) : send());

      if (result.success) {
        target.status = PostTargetStatus.PUBLISHED;
        target.externalPostId = result.platformPostId;
        target.externalPostUrl = result.platformPostUrl;
        target.errorMessage = null;
        target.publishedAt = result.publishedAt || new Date();
        this.logger.log(`Successfully published target [${platform}:${accountId}] -> ID: ${result.platformPostId}`);
      } else {
        target.status = PostTargetStatus.FAILED;
        target.errorMessage = result.errorMessage || 'Publishing rejected by platform.';
        target.retryCount = (target.retryCount || 0) + 1;
        target.lastRetryAt = new Date();
        this.logger.error(`Target [${platform}:${accountId}] failed: ${result.errorMessage}`);

        if (result.requiresReauth) {
          await this.flagAccountForReauth(accountId, target.errorMessage);
        }
      }
    } catch (error: any) {
      target.status = PostTargetStatus.FAILED;
      target.errorMessage = error.message || 'Execution exception occurred';
      target.retryCount = (target.retryCount || 0) + 1;
      target.lastRetryAt = new Date();
      this.logger.error(`Target [${target.platform}] error: ${error.message}`);
    }
  }

  private async flagAccountForReauth(accountId: string, reason: string) {
    try {
      await this.socialAccountsService.markNeedsReauth(accountId, reason);
    } catch (err: any) {
      this.logger.warn(`Failed to flag account ${accountId} for re-authentication: ${err.message}`);
    }
  }

  /**
   * Retries publishing for a specific failed target on a post.
   */
  async retryTarget(postId: string, accountId: string, userId: string, version?: Date): Promise<PostDocument> {
    const find = () => this.postModel.findOne({ _id: new Types.ObjectId(postId), isDeleted: false }).populate('targets.accountId');
    const targetOf = (post: PostDocument) => post.targets.find((t: any) => (t.accountId?._id || t.accountId)?.toString() === accountId);

    const current = await find();
    if (!current) throw new NotFoundException('Post not found.');
    const wanted = targetOf(current);
    if (!wanted) throw new NotFoundException('Target account not found on this post.');
    if (wanted.status === PostTargetStatus.PUBLISHED) throw new BadRequestException('This platform has already been published successfully.');

    const previous = await this.claim(postId, {
      ...(version ? { updatedAt: version } : {}),
      targets: { $elemMatch: { accountId: new Types.ObjectId(accountId), status: { $ne: PostTargetStatus.PUBLISHED } } },
    });
    const post = (await find())!;
    const target = targetOf(post)!;

    this.logger.log(`Retrying target [${target.platform}:${accountId}] for post [${postId}] by user [${userId}]`);
    await this.publishToTarget(post, target);

    this.applyAggregateStatus(post);
    // Other accounts have not been tried yet: the post goes back to where it was.
    if (post.status === PostStatus.PUBLISHING) post.status = previous;
    const saved = await post.save();
    await this.notifyOutcome(saved);
    return saved;
  }

  /**
   * Assisted publishing: the user confirms they shared an `awaiting_share` target through the
   * platform's own dialog. Optionally records the link of the resulting post.
   */
  async markTargetShared(postId: string, accountId: string, postUrl?: string): Promise<PostDocument> {
    const post = await this.postModel.findOne({ _id: new Types.ObjectId(postId), isDeleted: false });
    if (!post) throw new NotFoundException('Post not found.');

    const target = post.targets.find((t: any) => t.accountId.toString() === accountId);
    if (!target) throw new NotFoundException('Target account not found on this post.');
    if (target.status === PostTargetStatus.PUBLISHED) return post;
    if (post.status === PostStatus.PUBLISHING) throw new ConflictException('This post is being published. Please wait a moment.');
    if (target.status !== PostTargetStatus.AWAITING_SHARE) {
      throw new BadRequestException('Only posts waiting to be shared can be marked as shared.');
    }

    const url = postUrl?.trim();
    if (url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new BadRequestException('The post link must be a valid URL.');
      }
      if (parsed.protocol !== 'https:' || !/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i.test(parsed.hostname)) {
        throw new BadRequestException('The post link must be a facebook.com link.');
      }
      target.externalPostUrl = parsed.toString();
    }

    target.status = PostTargetStatus.PUBLISHED;
    target.publishedAt = new Date();
    target.errorMessage = undefined;

    this.applyAggregateStatus(post);
    post.markModified('targets');
    const saved = await post.save();
    try {
      await this.notificationsService.sendNotification({
        userId: saved.userId.toString(), workspaceId: saved.workspaceId.toString(),
        title: 'Facebook share marked as complete',
        message: 'You confirmed that you shared this post on Facebook. Activity on personal profiles cannot be synced through the Facebook Page API.',
        type: 'success', category: 'publishing', platforms: ['facebook'],
        eventType: 'share_confirmed', eventKey: `share-confirmed:${postId}:${accountId}`,
        accountIds: [accountId],
        link: `/user/posts/view/${postId}`,
      });
    } catch (error: any) {
      this.logger.warn(`Failed to notify share confirmation: ${error.message}`);
    }
    return saved;
  }
}
