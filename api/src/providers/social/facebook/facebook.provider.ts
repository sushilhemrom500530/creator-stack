import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { SocialProvider } from '../social-provider.interface';
import {
  TokenResult,
  SocialProfile,
  SocialAccountContext,
  SocialAccountRef,
  PublishPostInput,
  PublishResult,
  AnalyticsParams,
  AnalyticsResult,
  AccountConnectedResult,
  AuthorizationUrlOptions,
} from '../social-provider.types';
import { FacebookOAuth } from './facebook.oauth';
import { FacebookClient } from './facebook.client';
import { FacebookGraphError } from './facebook.errors';
import {
  FacebookPageAccount,
  FACEBOOK_MESSAGING_PERMISSIONS,
  FACEBOOK_PAGE_WEBHOOK_FIELDS,
  FACEBOOK_REQUIRED_PUBLISH_PERMISSIONS,
} from './facebook.types';

const VIDEO_EXTENSIONS = /\.(mp4|mov|m4v|avi|wmv|webm|mkv|3gp)(\?|#|$)/i;

/** Facebook caps a single post's text at 63,206 characters. */
export const FACEBOOK_MAX_POST_LENGTH = 63206;
/** Practical cap for multi-photo posts (attached_media). */
export const FACEBOOK_MAX_PHOTOS = 10;

/** A Facebook connection of the person's own account (no Page): identity only, never a publishing target. */
export function isFacebookProfileConnection(metadata?: Record<string, any> | null): boolean {
  return metadata?.connectionType === 'profile';
}

export const FACEBOOK_PROFILE_PUBLISH_ERROR =
  "Facebook doesn't allow apps to post to personal profiles. Connect a Facebook Page (managed by your account) to publish.";

export function isFacebookVideoUrl(url: string): boolean {
  return VIDEO_EXTENSIONS.test(url) || /\/video\/upload\//i.test(url);
}

@Injectable()
export class FacebookProvider implements SocialProvider {
  readonly platform = SocialPlatform.FACEBOOK;
  private readonly logger = new Logger(FacebookProvider.name);

  constructor(
    private readonly facebookOAuth: FacebookOAuth,
    private readonly facebookClient: FacebookClient,
  ) {}

  /**
   * Generates Facebook OAuth URL.
   */
  getAuthorizationUrl(state: string, redirectUri?: string, options?: AuthorizationUrlOptions): string {
    return this.facebookOAuth.getAuthorizationUrl(state, redirectUri, options);
  }

  /**
   * Exchanges the code for a long-lived user token and builds the connection:
   *  - primary: the person's own Facebook account (`connectionType: 'profile'`). Always connected.
   *    Meta does not let apps post to personal profiles, so posts to it are finished by the user
   *    (assisted sharing).
   *  - additionalAccounts: every Page the person shared in the dialog and can create content on
   *    (`connectionType: 'page'`), published to automatically with its Page token.
   * Declining the Page permissions is fine: the main account still connects.
   */
  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    // 1. Short-lived user token -> 60-day long-lived user token
    const shortLived = await this.facebookOAuth.exchangeCodeForShortLivedToken(code, redirectUri);
    const longLived = await this.facebookOAuth.exchangeForLongLivedUserToken(shortLived.access_token);
    const userToken = longLived.access_token;
    const userTokenExpiresAt = longLived.expires_in
      ? new Date(Date.now() + longLived.expires_in * 1000)
      : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000); // 60 days fallback

    // 2. Who signed in, what was granted, and which Pages were shared.
    const [facebookUser, granted, pages] = await Promise.all([
      this.facebookOAuth.fetchUserProfile(userToken),
      this.facebookOAuth.fetchGrantedPermissions(userToken),
      this.facebookOAuth.fetchManagedPages(userToken).catch((error: any) => {
        // Page permissions declined or unavailable: connect the main account only.
        this.logger.warn(`Could not list Facebook Pages (connecting the account only): ${error?.message}`);
        return [] as FacebookPageAccount[];
      }),
    ]);

    if (!facebookUser) {
      throw new BadRequestException('Could not read your Facebook account. Please try connecting again.');
    }

    const missingPublishPermissions = granted
      ? FACEBOOK_REQUIRED_PUBLISH_PERMISSIONS.filter((p) => !granted.includes(p))
      : [];
    const missingMessagingPermissions = granted
      ? FACEBOOK_MESSAGING_PERMISSIONS.filter((p) => !granted.includes(p))
      : [];
    const publishablePages =
      missingPublishPermissions.length === 0 ? (pages || []).filter((p) => this.canPublishToPage(p)) : [];
    const connectedPages = (pages || []).filter((page) => publishablePages.includes(page) || (
      page.access_token && granted?.includes('pages_read_engagement') && missingMessagingPermissions.length === 0 &&
      (!page.tasks || page.tasks.includes('MESSAGING'))
    ));
    const discoveredPages = (pages || []).map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      picture: p.picture?.data?.url,
      fanCount: p.fan_count || p.followers_count || 0,
      connected: connectedPages.includes(p),
    }));

    // A Page may grant Messenger access independently of publishing.
    const additionalAccounts: TokenResult[] = connectedPages.map((page) => ({
      accessToken: page.access_token, // Page token derived from a long-lived user token does not expire
      refreshToken: userToken, // used to re-derive the Page token
      expiresIn: longLived.expires_in,
      tokenExpiresAt: null,
      scopes: granted || [],
      profile: {
        platformAccountId: page.id,
        accountName: page.name,
        profilePictureUrl: page.picture?.data?.url,
        followersCount: page.followers_count || page.fan_count || 0,
      },
      metadata: {
        connectionType: 'page',
        canPublish: publishablePages.includes(page),
        pageId: page.id,
        pageName: page.name,
        category: page.category,
        pageTasks: page.tasks || [],
        userTokenExpiresAt: userTokenExpiresAt.toISOString(),
        missingMessagingPermissions,
        facebookUser,
      },
    }));

    // 4. Primary: the person's own Facebook account.
    return {
      accessToken: userToken,
      refreshToken: userToken,
      expiresIn: longLived.expires_in,
      tokenExpiresAt: userTokenExpiresAt,
      scopes: granted || [],
      profile: {
        platformAccountId: facebookUser.id,
        accountName: facebookUser.name,
        profilePictureUrl: facebookUser.pictureUrl,
      },
      metadata: {
        connectionType: 'profile',
        canPublish: false,
        facebookUser,
        discoveredPages,
        connectedPageIds: connectedPages.map((p) => p.id),
        missingPublishPermissions: (pages || []).length > 0 ? missingPublishPermissions : [],
        userTokenExpiresAt: userTokenExpiresAt.toISOString(),
      },
      additionalAccounts,
    };
  }

  /** The person can create posts on this Page (tasks are absent for some legacy roles). */
  private canPublishToPage(page: FacebookPageAccount): boolean {
    return Boolean(page.access_token) && (!page.tasks || page.tasks.includes('CREATE_CONTENT'));
  }

  /**
   * Retrieves profile details for the Facebook Page.
   */
  async getAccount(accessToken: string): Promise<SocialProfile> {
    // Meta /me with a Page Access Token resolves to the Facebook Page directly
    const details = await this.facebookClient.getPageDetails('me', accessToken);
    const followers = details.followers_count || details.fan_count || 0;

    return {
      platformAccountId: details.id,
      accountName: details.name,
      profilePictureUrl: details.picture?.data?.url,
      followersCount: followers,
      metadata: {
        category: details.category,
        fanCount: followers,
      },
    };
  }

  /**
   * Re-derives the Page Access Token for the connected Page using the long-lived User Token.
   */
  async refreshToken(userLongLivedToken: string, account?: SocialAccountRef): Promise<TokenResult> {
    const facebookUser = await this.facebookOAuth.fetchUserProfile(userLongLivedToken);

    // Personal-account connection: the stored id is the user's own id. Validating the user token is
    // enough; also report which Pages are currently available.
    if (facebookUser && account?.platformAccountId === facebookUser.id) {
      const available = await this.facebookOAuth.fetchManagedPages(userLongLivedToken).catch(() => [] as FacebookPageAccount[]);
      return {
        accessToken: userLongLivedToken,
        refreshToken: userLongLivedToken,
        metadata: {
          facebookUser,
          discoveredPages: available.map((p) => ({ id: p.id, name: p.name, category: p.category, picture: p.picture?.data?.url })),
        },
      };
    }

    const pages = await this.facebookOAuth.fetchManagedPages(userLongLivedToken);

    if (!pages || pages.length === 0) {
      throw new BadRequestException('Failed to refresh: No accessible Facebook Pages found.');
    }

    const page = account?.platformAccountId
      ? pages.find((p) => p.id === account.platformAccountId)
      : pages[0];

    if (!page) {
      throw new BadRequestException(
        'This Facebook Page is no longer accessible with your Facebook login. Please reconnect the Page.',
      );
    }

    return {
      accessToken: page.access_token,
      refreshToken: userLongLivedToken,
      tokenExpiresAt: null,
      // Keeps the "Connected via" identity current (name/photo changes) and backfills older connections.
      ...(facebookUser ? { metadata: { facebookUser } } : {}),
    };
  }

  /**
   * Subscribes the Page to Messenger + feed webhooks. Never throws: the connection itself
   * is still usable for publishing, so we only record the outcome.
   */
  async onAccountConnected(account: SocialAccountContext): Promise<AccountConnectedResult> {
    // Webhooks (Messenger, Page feed) exist only for Pages.
    if (isFacebookProfileConnection(account.metadata)) {
      return { metadata: {} };
    }
    try {
      const ok = await this.facebookClient.subscribePageToWebhooks(account.platformAccountId, account.accessToken);
      return {
        metadata: {
          webhooksSubscribed: ok,
          webhookFields: ok ? [...FACEBOOK_PAGE_WEBHOOK_FIELDS] : [],
          webhookSubscribedAt: ok ? new Date().toISOString() : null,
          webhookError: ok ? null : 'Facebook did not confirm the webhook subscription.',
        },
      };
    } catch (error: any) {
      this.logger.warn(`Webhook subscription failed for Page [${account.platformAccountId}]: ${error.message}`);
      return {
        metadata: {
          webhooksSubscribed: false,
          webhookFields: [],
          webhookSubscribedAt: null,
          webhookError: error.message || 'Webhook subscription failed.',
        },
      };
    }
  }

  /** True when the Page was subscribed before newer webhook fields (delivery / read receipts) were added. */
  isAccountSetupOutdated(metadata?: Record<string, any>): boolean {
    if (isFacebookProfileConnection(metadata)) return false;
    const current: string[] = Array.isArray(metadata?.webhookFields) ? metadata.webhookFields : [];
    return FACEBOOK_PAGE_WEBHOOK_FIELDS.some((field) => !current.includes(field));
  }

  async onAccountDisconnected(account: SocialAccountContext): Promise<void> {
    if (isFacebookProfileConnection(account.metadata)) return;
    try {
      await this.facebookClient.unsubscribePageFromWebhooks(account.platformAccountId, account.accessToken);
    } catch (error: any) {
      this.logger.warn(`Webhook unsubscribe failed for Page [${account.platformAccountId}]: ${error.message}`);
    }
  }

  /**
   * Publishes post to Facebook Page: video, single photo, multi-photo album post, or text/link post.
   */
  async publishPost(account: SocialAccountContext, post: PublishPostInput): Promise<PublishResult> {
    if (isFacebookProfileConnection(account.metadata)) {
      return { success: false, errorMessage: FACEBOOK_PROFILE_PUBLISH_ERROR };
    }
    if (account.metadata?.canPublish === false) {
      return { success: false, errorMessage: 'This Facebook Page is connected for Messenger. Grant publishing access to post to it.' };
    }
    const pageId = account.platformAccountId;
    const pageAccessToken = account.accessToken;
    const mediaUrls = (post.mediaUrls || []).filter(Boolean);
    const content = post.content || '';

    try {
      if (content.length > FACEBOOK_MAX_POST_LENGTH) {
        throw new BadRequestException(`Facebook posts are limited to ${FACEBOOK_MAX_POST_LENGTH} characters.`);
      }

      let resultId: string;
      let fallbackUrl: string;

      const hasVideo = mediaUrls.length > 0 && (post.options?.isVideo || mediaUrls.some(isFacebookVideoUrl));

      if (hasVideo) {
        if (mediaUrls.length > 1) {
          throw new BadRequestException('Facebook video posts support exactly one video and no extra photos.');
        }
        const videoRes = await this.facebookClient.publishVideo(
          pageId,
          pageAccessToken,
          mediaUrls[0],
          content,
          post.options?.title,
        );
        resultId = videoRes.id;
        fallbackUrl = `https://www.facebook.com/${pageId}/videos/${videoRes.id}`;
      } else if (mediaUrls.length > 1) {
        if (mediaUrls.length > FACEBOOK_MAX_PHOTOS) {
          throw new BadRequestException(`Facebook posts support up to ${FACEBOOK_MAX_PHOTOS} photos.`);
        }
        // Upload photos unpublished (order preserved), then attach them to a single feed post.
        const uploaded = await Promise.all(
          mediaUrls.map((url) => this.facebookClient.publishPhoto(pageId, pageAccessToken, url, undefined, false)),
        );
        const feedRes = await this.facebookClient.publishFeed(
          pageId,
          pageAccessToken,
          content,
          undefined,
          undefined,
          uploaded.map((p) => p.id),
        );
        resultId = feedRes.id;
        fallbackUrl = `https://www.facebook.com/${feedRes.id}`;
      } else if (mediaUrls.length === 1) {
        const photoRes = await this.facebookClient.publishPhoto(pageId, pageAccessToken, mediaUrls[0], content);
        resultId = photoRes.post_id || photoRes.id;
        fallbackUrl = `https://www.facebook.com/${resultId}`;
      } else {
        if (!content.trim() && !post.linkUrl) {
          throw new BadRequestException('A Facebook post needs text, a link, or media.');
        }
        const feedRes = await this.facebookClient.publishFeed(
          pageId,
          pageAccessToken,
          content,
          post.linkUrl,
          post.scheduledAt ? Math.floor(new Date(post.scheduledAt).getTime() / 1000) : undefined,
        );
        resultId = feedRes.id;
        fallbackUrl = `https://www.facebook.com/${feedRes.id}`;
      }

      const permalink = await this.facebookClient.getPermalink(resultId, pageAccessToken);

      this.logger.log(`Successfully published post to Facebook Page [${pageId}]: ${resultId}`);

      return {
        success: true,
        platformPostId: resultId,
        platformPostUrl: permalink || fallbackUrl,
        publishedAt: new Date(),
      };
    } catch (error: any) {
      this.logger.error(`Facebook post publishing failed: ${error.message}`);
      const graphError = error instanceof FacebookGraphError ? error : undefined;
      return {
        success: false,
        errorMessage: error.message || 'Unknown Facebook publishing error',
        errorCode: graphError?.code !== undefined ? String(graphError.code) : undefined,
        requiresReauth: graphError?.requiresReauth || false,
      };
    }
  }

  /**
   * Deletes a published post from Facebook.
   */
  async deletePost(account: SocialAccountContext, externalPostId: string): Promise<void> {
    await this.facebookClient.deletePost(externalPostId, account.accessToken);
  }

  /**
   * Aggregates Page insights and engagement statistics.
   */
  async getAnalytics(account: SocialAccountContext, params: AnalyticsParams): Promise<AnalyticsResult> {
    const since = Math.floor(new Date(params.startDate).getTime() / 1000);
    const until = Math.floor(new Date(params.endDate).getTime() / 1000);

    const insights = await this.facebookClient.getPageInsights(
      account.platformAccountId,
      account.accessToken,
      since,
      until,
    );

    let impressions = 0;
    let reach = 0;
    let engagements = 0;

    for (const metric of insights.data) {
      const latestValue = metric.values[metric.values.length - 1]?.value;
      const numericVal = typeof latestValue === 'number' ? latestValue : 0;

      if (metric.name === 'page_impressions') impressions = numericVal;
      if (metric.name === 'page_impressions_unique') reach = numericVal;
      if (metric.name === 'page_engaged_users' || metric.name === 'page_post_engagements') {
        engagements += numericVal;
      }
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
