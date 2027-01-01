import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Post, PostDocument, PostStatus, PostTargetStatus } from '../posts/schemas/post.schema';
import { PublishingService } from '../publishing/publishing.service';
import { SocialAccount, SocialAccountDocument, SocialAccountStatus } from '../social-accounts/schemas/social-account.schema';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { SocialAccountsService } from '../social-accounts/social-accounts.service';

/** Max posts claimed per scheduler cycle. */
const SCHEDULER_BATCH_SIZE = 50;
/** A post still PUBLISHING after this long was interrupted (publishing itself takes seconds to a few minutes). */
const STALE_PUBLISHING_MS = 30 * 60 * 1000;

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);
  private isProcessing = false;

  constructor(
    @InjectModel(Post.name) private readonly postModel: Model<PostDocument>,
    @InjectModel(SocialAccount.name) private readonly socialAccountModel: Model<SocialAccountDocument>,
    private readonly publishingService: PublishingService,
    private readonly socialAccountsService: SocialAccountsService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /**
   * Runs every 30 seconds to pick up scheduled posts that are due for publishing.
   */
  @Cron(CronExpression.EVERY_30_SECONDS)
  async processDueScheduledPosts(): Promise<number> {
    if (this.isProcessing) {
      this.logger.debug('Scheduler job is already running, skipping cycle.');
      return 0;
    }

    this.isProcessing = true;

    try {
      await this.recoverInterruptedPublishing();

      let processedCount = 0;
      for (let i = 0; i < SCHEDULER_BATCH_SIZE; i++) {
        // Atomic claim (SCHEDULED -> PUBLISHING): with several API instances, each due post is
        // picked up by exactly one of them, so it is never published twice.
        const claimed = await this.postModel
          .findOneAndUpdate(
            { status: PostStatus.SCHEDULED, scheduledAt: { $lte: new Date() }, isDeleted: false, 'approval.state': { $ne: 'pending' } },
            { $set: { status: PostStatus.PUBLISHING } },
            { sort: { scheduledAt: 1 }, new: true },
          )
          .exec();
        if (!claimed) break;

        try {
          await this.publishingService.publishPost(claimed._id, { claimed: true });
          processedCount++;
        } catch (error: any) {
          this.logger.error(`Failed to publish scheduled post [${claimed._id}]: ${error.message}`);
          await this.failUnfinishedTargets(claimed._id, 'Scheduled publishing failed. Please retry.');
        }
      }

      if (processedCount > 0) {
        this.logger.log(`Published ${processedCount} scheduled post(s).`);
      }
      return processedCount;
    } catch (error: any) {
      this.logger.error(`Error in scheduled posts processor: ${error.message}`);
      return 0;
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * A post left in PUBLISHING (server restart or crash mid-publish) would otherwise stay stuck forever.
   * It is not re-published automatically: the platform may already have it, so the user retries.
   */
  async recoverInterruptedPublishing(): Promise<number> {
    const cutoff = new Date(Date.now() - STALE_PUBLISHING_MS);
    const stuck = await this.postModel
      .find({ status: PostStatus.PUBLISHING, updatedAt: { $lt: cutoff }, isDeleted: false })
      .select('_id')
      .limit(SCHEDULER_BATCH_SIZE)
      .exec();

    for (const post of stuck) {
      this.logger.warn(`Post [${post._id}] was interrupted while publishing; marking unfinished targets as failed.`);
      await this.failUnfinishedTargets(post._id, 'Publishing was interrupted. Check the platform, then retry if needed.');
    }
    return stuck.length;
  }

  /** Marks targets that never finished as failed and settles the post's overall status. */
  private async failUnfinishedTargets(postId: Types.ObjectId, reason: string): Promise<void> {
    try {
      const post = await this.postModel.findById(postId).exec();
      if (!post || post.status !== PostStatus.PUBLISHING) return;

      for (const target of post.targets) {
        if (target.status === PostTargetStatus.PENDING || target.status === PostTargetStatus.PROCESSING) {
          target.status = PostTargetStatus.FAILED;
          target.errorMessage = reason;
        }
      }
      const anyDone = post.targets.some(
        (t) => t.status === PostTargetStatus.PUBLISHED || t.status === PostTargetStatus.AWAITING_SHARE,
      );
      post.status = anyDone ? PostStatus.PARTIALLY_PUBLISHED : PostStatus.FAILED;
      post.markModified('targets');
      await post.save();
    } catch (error: any) {
      this.logger.error(`Could not settle post [${postId}] after a publishing failure: ${error.message}`);
    }
  }

  /**
   * Daily maintenance: checks for expiring tokens and triggers automatic refresh.
   */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async processTokenRefresh(): Promise<void> {
    await this.workspaces.switchOffDeleted().catch((error: Error) => this.logger.warn(`Could not clean up deleted workspaces: ${error.message}`));
    this.logger.log('Starting daily social account token health check...');
    const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    try {
      const expiringAccounts = await this.socialAccountModel.find({
        status: SocialAccountStatus.ACTIVE,
        tokenExpiresAt: { $ne: null, $lte: sevenDaysFromNow },
        isDeleted: false,
      }).exec();

      this.logger.log(`Found ${expiringAccounts.length} accounts with tokens expiring in the next 7 days.`);

      for (const account of expiringAccounts) {
        try {
          await this.socialAccountsService.refreshAccountToken(account._id.toString(), account.userId.toString());
          this.logger.log(`Auto-refreshed token for account [${account.platform}:${account.accountName}]`);
        } catch (err: any) {
          this.logger.warn(`Failed to auto-refresh token for [${account.platform}:${account.accountName}]: ${err.message}`);
        }
      }
    } catch (error: any) {
      this.logger.error(`Error in daily token refresh job: ${error.message}`);
    }
  }
}
