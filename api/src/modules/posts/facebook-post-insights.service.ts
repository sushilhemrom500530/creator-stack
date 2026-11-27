import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { decryptToken } from '../../common/utils';
import { FacebookClient } from '../../providers/social/facebook/facebook.client';
import { isFacebookProfileConnection, isFacebookVideoUrl } from '../../providers/social/facebook/facebook.provider';
import { SocialAccount, SocialAccountDocument, SocialPlatform } from '../social-accounts/schemas/social-account.schema';
import { PostsService } from './posts.service';
import { PostTargetStatus } from './schemas/post.schema';

@Injectable()
export class FacebookPostInsightsService {
  constructor(
    private readonly posts: PostsService,
    @InjectModel(SocialAccount.name) private readonly accounts: Model<SocialAccountDocument>,
    private readonly facebook: FacebookClient,
  ) {}

  async forPost(id: string, userId: string) {
    const post = await this.posts.findOne(id, userId);
    const destinations = post.targets.filter((t) => t.platform === SocialPlatform.FACEBOOK);
    const accounts = await this.accounts.find({
      _id: { $in: destinations.flatMap((t) => t.accountId ? [t.accountId._id] : []) },
      workspaceId: post.workspaceId,
      platform: SocialPlatform.FACEBOOK,
      isDeleted: false,
    }).select('accountName platformAccountId metadata status accessTokenEncrypted').lean();
    const byId = new Map(accounts.map((account) => [account._id.toString(), account]));

    const targets = await Promise.all(destinations.map(async (target) => {
      const accountId = target.accountId?._id.toString() ?? null;
      const account = accountId ? byId.get(accountId) : undefined;
      const label = { accountId, name: account?.accountName || 'Facebook account' };
      if (!account) return { ...label, note: 'This Facebook account is no longer connected.' };
      if (isFacebookProfileConnection(account.metadata)) return { ...label, note: 'Facebook provides in-app post analytics for Pages. Personal profile shares can be viewed on Facebook.' };
      if (target.status !== PostTargetStatus.PUBLISHED) return { ...label, note: 'Metrics become available after this post is published to the Page.' };
      const externalId = target.externalPostId;
      if (!externalId || !/^\d+(?:_\d+)?$/.test(externalId)) return { ...label, note: 'No Facebook post ID was recorded for this publication.' };
      if (account.status !== 'active') return { ...label, note: 'Reconnect this Facebook Page to refresh its metrics.' };
      const media = target.mediaOverrides?.length ? target.mediaOverrides : post.mediaUrls;
      const videoViews = !externalId.includes('_') && (target.options?.isVideo === true || !!media?.some(isFacebookVideoUrl));
      try {
        const counts = await this.facebook.getPostEngagement(externalId, decryptToken(account.accessTokenEncrypted), videoViews);
        return { ...label, ...counts, videoViews };
      } catch {
        return { ...label, note: 'Could not load metrics for this Page. Check its connection and try again.' };
      }
    }));
    return { targets };
  }
}
