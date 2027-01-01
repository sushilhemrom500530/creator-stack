import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Post, PostDocument, PostTargetStatus } from '../posts/schemas/post.schema';
import { SocialAccountsService } from '../social-accounts/social-accounts.service';
import { SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { WorkspaceCapability } from '../workspaces/utils/workspace-access.util';
import { fromCommentKey, toCommentKey } from './comment-key.util';
import { CommentAccount, CommentItem, COMMENT_PLATFORMS, CommentPlatforms } from './comment-platforms';
import { CommentTargetDto, ListCommentPostsDto } from './dto';

const MAX_REPLY: Partial<Record<SocialPlatform, number>> = { facebook: 8000, instagram: 2200, threads: 500 };

@Injectable()
export class CommentsService {
  constructor(
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    private readonly accounts: SocialAccountsService,
    private readonly platforms: CommentPlatforms,
  ) {}

  /** Published posts whose comments can be managed here: one entry per post and account. */
  async listPosts(userId: string, { workspaceId, accountId, page = 1, limit = 20 }: ListCommentPostsDto) {
    const connected = (await this.accounts.findAllByWorkspace(workspaceId, userId))
      .filter((a) => COMMENT_PLATFORMS.includes(a.platform) && a.metadata?.connectionType !== 'profile');
    const wanted = connected.filter((a) => !accountId || a._id.toString() === accountId);
    const match = { accountId: { $in: wanted.map((a) => a._id as Types.ObjectId) }, status: PostTargetStatus.PUBLISHED, externalPostId: { $type: 'string', $ne: '' } };
    const [result] = await this.posts.aggregate([
      { $match: { workspaceId: new Types.ObjectId(workspaceId), isDeleted: false, targets: { $elemMatch: match } } },
      { $project: { baseContent: 1, mediaUrls: 1, targets: 1 } },
      { $unwind: '$targets' },
      { $match: Object.fromEntries(Object.entries(match).map(([key, value]) => [`targets.${key}`, value])) },
      { $sort: { 'targets.publishedAt': -1, _id: -1 } },
      { $facet: { rows: [{ $skip: (page - 1) * limit }, { $limit: limit }], count: [{ $count: 'total' }] } },
    ]);
    const byId = new Map(wanted.map((a) => [a._id.toString(), a]));
    const total = result?.count?.[0]?.total || 0;
    return {
      data: (result?.rows || []).map(({ _id, baseContent, mediaUrls, targets: t }: any) => {
        const account = byId.get(t.accountId.toString())!;
        return {
          postId: _id, accountId: t.accountId, platform: t.platform, accountName: account.accountName,
          text: t.platformContent || baseContent || '', mediaUrl: (t.mediaOverrides?.length ? t.mediaOverrides : mediaUrls)?.[0], url: t.externalPostUrl, publishedAt: t.publishedAt,
        };
      }),
      accounts: connected.map((a) => ({ _id: a._id, accountName: a.accountName, platform: a.platform })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Runs one comment action on the account a post was published to, after checking that both are the caller's. */
  private async withTarget<T>(userId: string, target: CommentTargetDto, capability: WorkspaceCapability, action: (account: CommentAccount, externalPostId: string) => Promise<T>): Promise<T> {
    const account = await this.accounts.findOne(target.accountId, userId, capability);
    const post = await this.posts.findOne({ _id: new Types.ObjectId(target.postId), workspaceId: account.workspaceId, isDeleted: false }).lean();
    const published = post?.targets.find((t) => t.accountId.toString() === target.accountId && t.status === PostTargetStatus.PUBLISHED && t.externalPostId);
    if (!published) throw new NotFoundException('This post is not published on that account.');
    if (!COMMENT_PLATFORMS.includes(account.platform)) throw new BadRequestException('Comments are not available for this platform yet.');
    const { accessToken } = await this.accounts.getDecryptedTokens(target.accountId);
    try {
      return await action({ platform: account.platform, platformAccountId: account.platformAccountId, username: account.username, token: accessToken }, published.externalPostId!);
    } catch (error: any) {
      if (error?.requiresReauth === true) await this.accounts.markNeedsReauth(target.accountId, error.message);
      throw error;
    }
  }

  list(userId: string, target: CommentTargetDto, after?: string) {
    const signed = (comment: CommentItem): CommentItem => ({ ...comment, id: toCommentKey(target, comment.id), replies: comment.replies.map(signed) });
    return this.withTarget(userId, target, 'view', async (account, externalId) => {
      const page = await this.platforms.list(account, externalId, after);
      return { ...page, comments: page.comments.map(signed) };
    });
  }

  reply(userId: string, target: CommentTargetDto, commentId: string, text: string) {
    return this.withTarget(userId, target, 'content', async (account) => {
      const limit = MAX_REPLY[account.platform]!;
      if (text.length > limit) throw new BadRequestException(`The reply is too long. The limit is ${limit.toLocaleString('en-US')} characters.`);
      return { id: toCommentKey(target, await this.platforms.reply(account, fromCommentKey(target, commentId), text)) };
    });
  }

  setHidden(userId: string, target: CommentTargetDto, commentId: string, hidden: boolean) {
    return this.withTarget(userId, target, 'content', async (account) => {
      await this.platforms.setHidden(account, fromCommentKey(target, commentId), hidden);
      return { hidden };
    });
  }

  remove(userId: string, target: CommentTargetDto, commentId: string) {
    return this.withTarget(userId, target, 'content', async (account) => {
      await this.platforms.remove(account, fromCommentKey(target, commentId));
      return { deleted: true };
    });
  }
}
