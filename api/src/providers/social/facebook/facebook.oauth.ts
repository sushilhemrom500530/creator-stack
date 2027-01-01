import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import {
  MetaTokenResponse,
  MetaLongLivedTokenResponse,
  FacebookAccountsResponse,
  FacebookPageAccount,
  FacebookPermissionsResponse,
} from './facebook.types';
import { AuthorizationUrlOptions } from '../social-provider.types';

export const DEFAULT_FACEBOOK_SCOPES = [
  'public_profile',
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'read_insights',
  'pages_manage_metadata',
  'pages_messaging',
];

@Injectable()
export class FacebookOAuth {
  private readonly logger = new Logger(FacebookOAuth.name);

  constructor(private readonly configService: ConfigService) { }

  private getAppId(): string {
    return (
      this.configService.get<string>('social.meta.appId') ||
      this.configService.get<string>('META_APP_ID') ||
      this.configService.get<string>('FACEBOOK_CLIENT_ID') ||
      ''
    );
  }

  private getAppSecret(): string {
    return (
      this.configService.get<string>('social.meta.appSecret') ||
      this.configService.get<string>('META_APP_SECRET') ||
      this.configService.get<string>('FACEBOOK_CLIENT_SECRET') ||
      ''
    );
  }

  private getDefaultCallbackUrl(): string {
    return (
      this.configService.get<string>('social.meta.callbackUrl') ||
      this.configService.get<string>('FACEBOOK_REDIRECT_URI') ||
      this.configService.get<string>('META_CALLBACK_URL') ||
      'http://localhost:8080/api/v1/social-accounts/oauth/facebook/callback'
    );
  }

  private getGraphApiUrl(): string {
    const version = this.configService.get<string>('social.meta.graphVersion') || 'v21.0';
    return `https://graph.facebook.com/${version}`;
  }

  /**
   * Permissions requested in the Facebook dialog. Always includes `public_profile` (the person's own
   * account, the primary connection) plus the Page permissions. A "Facebook Login for Business" app
   * rejects a login that asks for `public_profile` alone ("This app needs at least one supported
   * permission"), and the Page permissions let the person optionally share Pages in the same step.
   */
  getScopes(): string[] {
    const configured = this.configService.get<string[]>('social.meta.scopes.facebook');
    const scopes = configured && configured.length > 0 ? configured : DEFAULT_FACEBOOK_SCOPES;
    return Array.from(new Set(['public_profile', ...scopes.map((s) => s.trim()).filter(Boolean)]));
  }

  /** Facebook Login for Business configuration id (META_FACEBOOK_CONFIG_ID), when one is set up. */
  getLoginConfigId(): string | undefined {
    const id =
      this.configService.get<string>('social.meta.facebookConfigId') ||
      this.configService.get<string>('META_FACEBOOK_CONFIG_ID');
    return id?.trim() || undefined;
  }

  /**
   * Generates Meta OAuth dialog URL.
   */
  getAuthorizationUrl(state: string, redirectUri?: string, options?: AuthorizationUrlOptions): string {
    const appId = this.getAppId();
    if (!appId) {
      throw new BadRequestException('META_APP_ID is not configured in server environment.');
    }

    const callbackUrl = redirectUri || this.getDefaultCallbackUrl();
    const version = this.configService.get<string>('social.meta.graphVersion') || 'v21.0';
    const configId = this.getLoginConfigId();

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: callbackUrl,
      state,
      response_type: 'code',
      // `popup` renders Facebook's compact dialog sized for a popup window (shows
      // "Continue as <name>" when the browser is already signed in to Facebook).
      display: options?.display === 'popup' ? 'popup' : 'page',
    });
    // Login for Business: a configuration defines the permissions; otherwise request them directly.
    if (configId) {
      params.set('config_id', configId);
      params.set('override_default_response_type', 'true');
    } else {
      params.set('scope', this.getScopes().join(','));
    }

    return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
  }

  /**
   * Exchanges authorization code for a short-lived user access token.
   */
  async exchangeCodeForShortLivedToken(code: string, redirectUri?: string): Promise<MetaTokenResponse> {
    const appId = this.getAppId();
    const appSecret = this.getAppSecret();
    const callbackUrl = redirectUri || this.getDefaultCallbackUrl();

    if (!appId || !appSecret) {
      throw new BadRequestException('Meta App ID or App Secret is missing in configuration.');
    }

    const url = `${this.getGraphApiUrl()}/oauth/access_token`;
    const params = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: callbackUrl,
      code,
    });

    try {
      const response = await fetch(`${url}?${params.toString()}`, { method: 'GET', signal: AbortSignal.timeout(30_000) });
      const data = await response.json();

      if (!response.ok || data.error) {
        this.logger.error(`Facebook OAuth code exchange failed: ${JSON.stringify(data.error || data)}`);
        throw new BadRequestException(data.error?.message || 'Failed to exchange Facebook authorization code.');
      }

      return data as MetaTokenResponse;
    } catch (error: any) {
      this.logger.error(`Failed to exchange Facebook code: ${error.message}`);
      throw new BadRequestException(error.message || 'Facebook token exchange request failed.');
    }
  }

  /**
   * Exchanges short-lived User Token for a 60-day Long-Lived User Access Token.
   */
  async exchangeForLongLivedUserToken(shortLivedToken: string): Promise<MetaLongLivedTokenResponse> {
    const appId = this.getAppId();
    const appSecret = this.getAppSecret();

    const url = `${this.getGraphApiUrl()}/oauth/access_token`;
    const params = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortLivedToken,
    });

    try {
      const response = await fetch(`${url}?${params.toString()}`, { method: 'GET', signal: AbortSignal.timeout(30_000) });
      const data = await response.json();

      if (!response.ok || data.error) {
        this.logger.error(`Facebook long-lived token exchange failed: ${JSON.stringify(data.error || data)}`);
        throw new BadRequestException(data.error?.message || 'Failed to exchange for long-lived Facebook token.');
      }

      return data as MetaLongLivedTokenResponse;
    } catch (error: any) {
      this.logger.error(`Long-lived token exchange failed: ${error.message}`);
      throw new BadRequestException(error.message);
    }
  }

  private appSecretProof(accessToken: string): string | undefined {
    const secret = this.getAppSecret();
    return secret ? crypto.createHmac('sha256', secret).update(accessToken).digest('hex') : undefined;
  }

  private withAuth(params: Record<string, string>, accessToken: string): string {
    const search = new URLSearchParams({ ...params, access_token: accessToken });
    const proof = this.appSecretProof(accessToken);
    if (proof) search.append('appsecret_proof', proof);
    return search.toString();
  }

  /**
   * Fetches all Facebook Pages managed by the authenticated user with Page Access Tokens.
   * Follows pagination so users managing many Pages still get all of them.
   */
  async fetchManagedPages(userAccessToken: string): Promise<FacebookPageAccount[]> {
    const query = this.withAuth(
      { fields: 'id,name,category,access_token,tasks,picture{url},fan_count,followers_count', limit: '100' },
      userAccessToken,
    );
    let url: string | undefined = `${this.getGraphApiUrl()}/me/accounts?${query}`;
    const pages: FacebookPageAccount[] = [];

    try {
      // Hard cap on result pages to avoid unbounded loops.
      for (let i = 0; url && i < 10; i++) {
        const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
        const data: FacebookAccountsResponse = await response.json();

        if (!response.ok || (data as any).error) {
          const err = (data as any).error;
          this.logger.error(`Failed to fetch Facebook Pages: ${JSON.stringify(err || data)}`);
          throw new BadRequestException(err?.message || 'Failed to fetch managed Facebook Pages.');
        }

        pages.push(...(data.data || []));
        url = data.paging?.next;
      }
      return pages;
    } catch (error: any) {
      this.logger.error(`Failed to retrieve managed pages: ${error.message}`);
      throw new BadRequestException(error.message);
    }
  }

  /**
   * Returns the permissions the user actually granted in the OAuth dialog.
   * Users can untick permissions, so we must not assume every requested scope was granted.
   * Returns null when the permission list could not be read (unknown, not "none").
   */
  async fetchGrantedPermissions(userAccessToken: string): Promise<string[] | null> {
    const url = `${this.getGraphApiUrl()}/me/permissions?${this.withAuth({}, userAccessToken)}`;
    try {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const data: FacebookPermissionsResponse = await response.json();
      if (!response.ok || (data as any).error) {
        this.logger.warn(`Could not read granted Facebook permissions: ${JSON.stringify((data as any).error || data)}`);
        return null;
      }
      return (data.data || []).filter((p) => p.status === 'granted').map((p) => p.permission);
    } catch (error: any) {
      this.logger.warn(`Could not read granted Facebook permissions: ${error.message}`);
      return null;
    }
  }

  /**
   * Reads the personal Facebook profile that authorized the connection (needs only `public_profile`).
   * Used purely for display ("Connected via <name>"): Meta's API does not allow publishing to
   * personal profiles, so this identity is never a publishing target. Returns null on any failure
   * so a profile lookup can never break an otherwise valid Page connection.
   */
  async fetchUserProfile(userAccessToken: string): Promise<FacebookUserIdentity | null> {
    const url = `${this.getGraphApiUrl()}/me?${this.withAuth({ fields: 'id,name,picture.width(200).height(200){url}' }, userAccessToken)}`;
    try {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const data = await response.json();
      if (!response.ok || data?.error || !data?.id) {
        this.logger.warn(`Could not read Facebook user profile: ${JSON.stringify(data?.error || data)}`);
        return null;
      }
      return { id: data.id, name: data.name || 'Facebook user', pictureUrl: data.picture?.data?.url };
    } catch (error: any) {
      this.logger.warn(`Could not read Facebook user profile: ${error.message}`);
      return null;
    }
  }
}

export interface FacebookUserIdentity {
  id: string;
  name: string;
  pictureUrl?: string;
}
