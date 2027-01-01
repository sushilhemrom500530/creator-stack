import { SocialPlatform } from '../../modules/social-accounts/schemas/social-account.schema';

/**
 * How the consent screen is presented. `popup` asks the platform for its compact,
 * popup-optimised dialog (Facebook's "Continue as …" window); `page` is a full-page redirect.
 */
export type OAuthDisplayMode = 'popup' | 'page';

export interface AuthorizationUrlOptions {
  display?: OAuthDisplayMode;
}

export interface TokenResult {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  /** `null` means the access token does not expire (e.g. Facebook Page tokens). */
  tokenExpiresAt?: Date | null;
  scopes?: string[];
  metadata?: Record<string, any>;
  /**
   * Account identity already resolved during the code exchange. When present the service uses it
   * instead of calling `getAccount(accessToken)` (e.g. a Facebook personal-account connection,
   * whose user token cannot be read as a Page).
   */
  profile?: SocialProfile;
  /**
   * Further accounts authorized in the same login, connected alongside the primary one
   * (e.g. the Facebook Pages a person shared while connecting their own Facebook account).
   * Each entry must carry its own profile.
   */
  additionalAccounts?: TokenResult[];
}

export interface SocialProfile {
  platformAccountId: string;
  accountName: string;
  username?: string;
  profilePictureUrl?: string;
  followersCount?: number;
  metadata?: Record<string, any>;
}

export interface SocialAccountContext {
  accountId: string;
  workspaceId: string;
  userId: string;
  platform: SocialPlatform;
  platformAccountId: string;
  accessToken: string;
  refreshToken?: string;
  metadata?: Record<string, any>;
}

/** Minimal identity of a stored account, used where the provider must target one specific account. */
export interface SocialAccountRef {
  platformAccountId: string;
}

export interface PublishPostInput {
  content: string;
  mediaUrls?: string[];
  linkUrl?: string;
  scheduledAt?: Date;
  options?: Record<string, any>;
}

export interface PublishResult {
  success: boolean;
  platformPostId?: string;
  platformPostUrl?: string;
  publishedAt?: Date;
  errorMessage?: string;
  /** Platform error code, when available, for diagnostics. */
  errorCode?: string;
  /** True when the failure was caused by an expired/revoked token and the user must reconnect. */
  requiresReauth?: boolean;
  rawResponse?: Record<string, any>;
}

/** Choices a person has to make for one account before posting (boards, audiences). */
export interface PublishOptions {
  boards?: { id: string; name: string }[];
  privacyLevels?: string[];
  commentDisabled?: boolean;
  duetDisabled?: boolean;
  stitchDisabled?: boolean;
  maxVideoSeconds?: number;
}

export interface AccountConnectedResult {
  /** Metadata to merge into the stored account (e.g. webhook subscription state). */
  metadata?: Record<string, any>;
}

export interface AnalyticsParams {
  startDate: Date;
  endDate: Date;
  metrics?: string[];
}

export interface AnalyticsResult {
  impressions: number;
  reach: number;
  engagements: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
  rawMetrics?: Record<string, any>;
}
