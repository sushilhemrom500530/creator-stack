import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FacebookClient } from '../facebook/facebook.client';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { SocialProvider } from '../social-provider.interface';
import {
  TokenResult,
  SocialProfile,
  SocialAccountContext,
  PublishPostInput,
  PublishResult,
  AnalyticsParams,
  AnalyticsResult,
  AuthorizationUrlOptions,
  SocialAccountRef,
  AccountConnectedResult,
} from '../social-provider.types';
import { InstagramOAuth } from './instagram.oauth';
import { InstagramClient } from './instagram.client';
import { isVideoUrl } from '../shared/platform-http';

@Injectable()
export class InstagramProvider implements SocialProvider {
  readonly platform = SocialPlatform.INSTAGRAM;
  private readonly logger = new Logger(InstagramProvider.name);

  constructor(
    private readonly instagramOAuth: InstagramOAuth,
    private readonly instagramClient: InstagramClient,
    private readonly facebookClient: FacebookClient,
    private readonly config: ConfigService,
  ) {}

  /** Instagram messages and comments arrive through the webhook subscription of the linked Facebook Page. */
  async onAccountConnected(account: SocialAccountContext): Promise<AccountConnectedResult> {
    const pageId = account.metadata?.facebookPageId;
    if (!pageId || !this.config.get<boolean>('social.meta.inboxPermissions')) return { metadata: {} };
    let webhookError: string | null = null;
    try {
      if (!(await this.facebookClient.subscribePageToWebhooks(pageId, account.accessToken))) webhookError = 'Instagram did not confirm message delivery.';
    } catch (error: any) {
      webhookError = error.message || 'Instagram messages could not be switched on.';
    }
    return { metadata: { webhooksSubscribed: !webhookError, webhookError } };
  }

  async onAccountDisconnected(account: SocialAccountContext): Promise<void> {
    if (account.metadata?.facebookPageId && account.metadata.webhooksSubscribed) {
      await this.facebookClient.unsubscribePageFromWebhooks(account.metadata.facebookPageId, account.accessToken);
    }
  }

  /**
   * Generates Instagram OAuth Authorization URL.
   */
  getAuthorizationUrl(state: string, redirectUri?: string, options?: AuthorizationUrlOptions): string {
    return this.instagramOAuth.getAuthorizationUrl(state, redirectUri, options);
  }

  /**
   * Exchanges code for short-lived token -> long-lived user token -> discovers linked Instagram Business accounts.
   */
  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    const shortLived = await this.instagramOAuth.exchangeCodeForShortLivedToken(code, redirectUri);
    const longLived = await this.instagramOAuth.exchangeForLongLivedUserToken(shortLived.access_token);

    const linked = await this.instagramOAuth.fetchLinkedInstagramAccounts(longLived.access_token);

    if (!linked || linked.length === 0) {
      throw new BadRequestException(
        'No Instagram Professional or Creator accounts found. Please ensure your Instagram account is switched to Professional/Creator and linked to a Facebook Page.',
      );
    }

    const tokenExpiresAt = new Date(Date.now() + (longLived.expires_in || 60 * 24 * 60 * 60) * 1000);
    // Every Instagram account shared in the login is connected, each with its own Page's token.
    const [primary, ...others] = linked.map(({ page, instagramAccount: ig }): TokenResult => ({
      accessToken: page.access_token,
      refreshToken: longLived.access_token, // long-lived user token
      expiresIn: longLived.expires_in,
      tokenExpiresAt,
      profile: {
        platformAccountId: ig.id,
        accountName: ig.name || ig.username,
        username: ig.username,
        profilePictureUrl: ig.profile_picture_url,
        followersCount: ig.followers_count,
      },
      metadata: { instagramUserId: ig.id, instagramUsername: ig.username, facebookPageId: page.id, facebookPageName: page.name },
    }));
    return { ...primary, additionalAccounts: others };
  }

  /**
   * Fetches Instagram Profile information.
   */
  async getAccount(accessToken: string): Promise<SocialProfile> {
    // When connecting Instagram, the metadata contains the igUserId.
    // However, if called with accessToken directly, we query the linked Instagram details
    return {
      platformAccountId: '', // Populated by service using metadata.instagramUserId
      accountName: 'Instagram Business',
      username: '',
    };
  }

  /**
   * Refreshes Instagram access tokens.
   */
  async refreshToken(userLongLivedToken: string, account?: SocialAccountRef): Promise<TokenResult> {
    const linked = await this.instagramOAuth.fetchLinkedInstagramAccounts(userLongLivedToken);
    if (!linked || linked.length === 0) {
      throw new BadRequestException('Failed to refresh Instagram account: No linked business accounts found.');
    }

    // One login can manage several Instagram accounts: never hand this one another account's token.
    const match = account?.platformAccountId ? linked.find((l) => l.instagramAccount.id === account.platformAccountId) : linked[0];
    if (!match) {
      throw new BadRequestException('This Instagram account is no longer linked to a Facebook Page you manage.');
    }
    return {
      accessToken: match.page.access_token,
      metadata: { facebookPageId: match.page.id, facebookPageName: match.page.name },
      refreshToken: userLongLivedToken,
      tokenExpiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
    };
  }

  /**
   * Publishes media to Instagram via two-step container pipeline.
   */
  async publishPost(account: SocialAccountContext, post: PublishPostInput): Promise<PublishResult> {
    const igUserId = account.platformAccountId || account.metadata?.instagramUserId;
    const pageAccessToken = account.accessToken;

    if (!igUserId) {
      return {
        success: false,
        errorMessage: 'Instagram User ID is missing in account configuration.',
      };
    }

    if (!post.mediaUrls || post.mediaUrls.length === 0) {
      return {
        success: false,
        errorMessage: 'Instagram requires at least one image or video to publish a post.',
      };
    }

    try {
      const urls = post.mediaUrls;
      const create = (fields: Record<string, string>) => this.instagramClient.createContainer(igUserId, pageAccessToken, fields);
      const media = (url: string): Record<string, string> => isVideoUrl(url)
        ? { media_type: urls.length > 1 ? 'VIDEO' : 'REELS', video_url: url }
        : { image_url: url };
      const caption: Record<string, string> = post.content ? { caption: post.content } : {};
      let containerId: string;

      if (urls.length === 1) {
        containerId = (await create({ ...media(urls[0]), ...caption })).id;
      } else {
        // Carousel: every item is prepared first, and all must be ready before they can be combined.
        const items = await Promise.all(urls.map((url) => create({ ...media(url), is_carousel_item: 'true' })));
        await Promise.all(items.map((item) => this.instagramClient.pollContainerStatus(item.id, pageAccessToken)));
        containerId = (await create({ media_type: 'CAROUSEL', children: items.map((item) => item.id).join(','), ...caption })).id;
      }

      // 2. Wait until Instagram has processed the media
      await this.instagramClient.pollContainerStatus(containerId, pageAccessToken);

      // 3. Publish the ready container
      const publishRes = await this.instagramClient.publishContainer(igUserId, pageAccessToken, containerId);

      this.logger.log(`Successfully published Instagram post [${igUserId}]: ${publishRes.id}`);

      return {
        success: true,
        platformPostId: publishRes.id,
        platformPostUrl: await this.instagramClient.getPermalink(publishRes.id, pageAccessToken),
        publishedAt: new Date(),
      };
    } catch (error: any) {
      this.logger.error(`Instagram publish failed: ${error.message}`);
      return {
        success: false,
        errorMessage: error.message || 'Unknown Instagram publishing error',
      };
    }
  }

  /**
   * Retrieves Instagram Analytics and Metrics.
   */
  async getAnalytics(account: SocialAccountContext, params: AnalyticsParams): Promise<AnalyticsResult> {
    const igUserId = account.platformAccountId || account.metadata?.instagramUserId;
    if (!igUserId) {
      return { impressions: 0, reach: 0, engagements: 0, likes: 0, comments: 0, shares: 0, clicks: 0 };
    }

    const since = Math.floor(new Date(params.startDate).getTime() / 1000);
    const until = Math.floor(new Date(params.endDate).getTime() / 1000);

    const insights = await this.instagramClient.getAccountInsights(
      igUserId,
      account.accessToken,
      since,
      until,
    );

    let impressions = 0;
    let reach = 0;
    let engagements = 0;

    for (const metric of insights.data || []) {
      const totalVal = metric.values?.reduce((sum, v) => sum + (v.value || 0), 0) || 0;
      if (metric.name === 'impressions') impressions = totalVal;
      if (metric.name === 'reach') reach = totalVal;
      if (metric.name === 'total_interactions') engagements = totalVal;
    }

    return {
      impressions,
      reach,
      engagements,
      likes: 0,
      comments: 0,
      shares: 0,
      clicks: 0,
      rawMetrics: { insights: insights.data },
    };
  }
}
