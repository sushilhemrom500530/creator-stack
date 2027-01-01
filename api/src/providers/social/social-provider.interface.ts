import { SocialPlatform } from '../../modules/social-accounts/schemas/social-account.schema';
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
  PublishOptions,
  AuthorizationUrlOptions,
} from './social-provider.types';

export interface SocialProvider {
  readonly platform: SocialPlatform;

  /** False while the server has no credentials for this platform. Providers without it are always offered. */
  isConfigured?(): boolean;

  /**
   * Generates the OAuth authorization URL with CSRF state and redirectUri.
   */
  getAuthorizationUrl(state: string, redirectUri?: string, options?: AuthorizationUrlOptions): string;

  /**
   * Exchanges an authorization code for short/long-lived access tokens.
   */
  exchangeCode(code: string, redirectUri?: string, state?: string): Promise<TokenResult>;

  /**
   * Fetches the user or page profile information using the access token.
   */
  getAccount(accessToken: string): Promise<SocialProfile>;

  /**
   * Refreshes an expired or expiring access token if supported by the platform.
   * `account` identifies which stored account is being refreshed (e.g. which Facebook Page).
   */
  refreshToken?(refreshToken: string, account?: SocialAccountRef): Promise<TokenResult>;

  /**
   * Post-connect hook (e.g. subscribe the account to webhooks). Must not throw for non-critical failures.
   */
  onAccountConnected?(account: SocialAccountContext): Promise<AccountConnectedResult>;

  /** True when onAccountConnected should run again because the setup it records is out of date. */
  isAccountSetupOutdated?(metadata?: Record<string, any>): boolean;

  /**
   * Pre-disconnect hook (e.g. remove webhook subscription). Best effort.
   */
  onAccountDisconnected?(account: SocialAccountContext): Promise<void>;

  /**
   * Publishes a post (text, link, media) to the target social account.
   */
  publishPost(account: SocialAccountContext, post: PublishPostInput): Promise<PublishResult>;

  /** Loads the choices this account offers for a new post. */
  getPublishOptions?(account: SocialAccountContext): Promise<PublishOptions>;

  /**
   * Deletes a published post by external platform post ID.
   */
  deletePost?(account: SocialAccountContext, externalPostId: string): Promise<void>;

  /**
   * Fetches analytics & metrics for a given account.
   */
  getAnalytics?(account: SocialAccountContext, params: AnalyticsParams): Promise<AnalyticsResult>;
}
