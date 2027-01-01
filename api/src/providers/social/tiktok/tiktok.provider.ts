import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { PublishOptions, PublishPostInput, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { BasePlatformProvider } from '../shared/base.provider';
import { PlatformError, downloadMedia, expiresAt, formRequest, isVideoUrl, jsonRequest, platformRequest, pollUntil, toPlatformError, uploadRequest } from '../shared/platform-http';

const API = 'https://open.tiktokapis.com/v2';
const MB = 1024 * 1024;
/** Files up to 64 MB go in one piece. Larger ones use 32 MB pieces and the last piece takes the remainder. */
const SINGLE_CHUNK_BYTES = 64 * MB;
const CHUNK_BYTES = 32 * MB;

const FRIENDLY_ERRORS: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: 'Until TikTok has reviewed this app, it can only post as "Only me" to a private TikTok account.',
  spam_risk_too_many_posts: 'You have reached the number of posts TikTok allows through apps today. Try again tomorrow.',
  reached_active_user_cap: 'This app has reached its TikTok posting limit for today. Try again tomorrow.',
  privacy_level_option_mismatch: 'That audience is no longer available for this TikTok account. Choose another one.',
};

const AUTH_ERRORS = new Set(['access_token_invalid', 'scope_not_authorized']);

@Injectable()
export class TikTokProvider extends BasePlatformProvider {
  readonly platform = SocialPlatform.TIKTOK;
  protected readonly label = 'TikTok';
  protected readonly configKey = 'tiktok';

  getAuthorizationUrl(state: string, redirectUri?: string): string {
    const { clientId, callbackUrl, scopes } = this.credentials(redirectUri);
    return `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams({ client_key: clientId, scope: scopes.join(','), response_type: 'code', redirect_uri: callbackUrl, state })}`;
  }

  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'authorization_code', code, redirect_uri: this.credentials(redirectUri).callbackUrl });
  }

  async refreshToken(refreshToken: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private async toTokens(fields: Record<string, string>): Promise<TokenResult> {
    const { clientId, clientSecret } = this.credentials();
    const { data } = await platformRequest(this.label, `${API}/oauth/token/`, formRequest({ ...fields, client_key: clientId, client_secret: clientSecret }));
    // TikTok can answer a rejected code with HTTP 200.
    if (!data.access_token) throw toPlatformError(this.label, 400, data);
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenExpiresAt: expiresAt(data.expires_in), scopes: data.scope?.split(',') };
  }

  /** TikTok reports failures in `error.code`, sometimes together with HTTP 200. */
  private async call(path: string, init: RequestInit): Promise<Record<string, any>> {
    let code: string | undefined;
    try {
      const { data } = await platformRequest(this.label, `${API}${path}`, init);
      code = data.error?.code;
      if (!code || code === 'ok') return data.data ?? {};
      throw toPlatformError(this.label, code === 'rate_limit_exceeded' ? 429 : 400, data);
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      const reason = error.code ?? code ?? '';
      if (AUTH_ERRORS.has(reason)) throw new PlatformError('Your TikTok connection has expired or is missing a permission. Reconnect it to continue.', { code: reason, requiresReauth: true });
      if (FRIENDLY_ERRORS[reason]) throw new PlatformError(FRIENDLY_ERRORS[reason], { code: reason });
      throw error;
    }
  }

  async getAccount(accessToken: string): Promise<SocialProfile> {
    const { user } = await this.call('/user/info/?fields=open_id,display_name,avatar_url', jsonRequest(accessToken));
    if (!user?.open_id) throw new PlatformError('TikTok did not return your profile. Try connecting again.');
    return { platformAccountId: user.open_id, accountName: user.display_name || 'TikTok account', profilePictureUrl: user.avatar_url };
  }

  /** TikTok requires the audience choices and limits to come from the account at the time of posting. */
  async getPublishOptions(account: SocialAccountContext): Promise<PublishOptions> {
    const creator = await this.call('/post/publish/creator_info/query/', jsonRequest(account.accessToken, {}));
    return {
      privacyLevels: creator.privacy_level_options ?? [],
      commentDisabled: Boolean(creator.comment_disabled),
      duetDisabled: Boolean(creator.duet_disabled),
      stitchDisabled: Boolean(creator.stitch_disabled),
      maxVideoSeconds: creator.max_video_post_duration_sec,
    };
  }

  protected async send(account: SocialAccountContext, post: PublishPostInput) {
    const [url, ...others] = post.mediaUrls ?? [];
    if (!url || others.length || !isVideoUrl(url)) throw new PlatformError('TikTok posts need exactly one video.');
    const options = post.options ?? {};
    const creator = await this.getPublishOptions(account);
    if (!options.privacyLevel) throw new PlatformError('Choose who can see the TikTok video.');
    if (!creator.privacyLevels?.includes(options.privacyLevel)) throw new PlatformError(FRIENDLY_ERRORS.privacy_level_option_mismatch);

    const { bytes, contentType } = await downloadMedia(url);
    const size = bytes.byteLength;
    const chunkSize = size <= SINGLE_CHUNK_BYTES ? size : CHUNK_BYTES;
    const chunks = Math.max(1, Math.floor(size / chunkSize));
    const { publish_id: publishId, upload_url: uploadUrl } = await this.call('/post/publish/video/init/', jsonRequest(account.accessToken, {
      post_info: {
        title: post.content,
        privacy_level: options.privacyLevel,
        disable_comment: creator.commentDisabled || options.allowComment !== true,
        disable_duet: creator.duetDisabled || options.allowDuet !== true,
        disable_stitch: creator.stitchDisabled || options.allowStitch !== true,
        brand_content_toggle: options.paidPartnership === true,
        brand_organic_toggle: options.ownBrand === true,
        is_aigc: options.aiGenerated === true,
      },
      source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: chunks },
    }));
    for (let index = 0; index < chunks; index++) {
      const start = index * chunkSize;
      const end = index === chunks - 1 ? size : start + chunkSize;
      await platformRequest(this.label, uploadUrl, uploadRequest('PUT', bytes.slice(start, end), { 'Content-Type': contentType, 'Content-Range': `bytes ${start}-${end - 1}/${size}` }));
    }

    const postId = await pollUntil(async () => {
      const state = await this.call('/post/publish/status/fetch/', jsonRequest(account.accessToken, { publish_id: publishId }));
      if (state.status === 'FAILED') throw new PlatformError(FRIENDLY_ERRORS[state.fail_reason] ?? `TikTok could not publish this video${state.fail_reason ? ` (${String(state.fail_reason).replace(/_/g, ' ')})` : ''}.`, { code: state.fail_reason });
      // The public id is only present for videos everyone can see.
      return state.status === 'PUBLISH_COMPLETE' ? String(state.publicaly_available_post_id?.[0] ?? publishId) : undefined;
    }, { timeoutMessage: 'TikTok is still processing this video. Check your TikTok account before trying again, so it is not posted twice.' });
    return { id: postId };
  }
}
