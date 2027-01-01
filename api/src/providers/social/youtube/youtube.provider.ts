import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { PublishPostInput, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { BasePlatformProvider } from '../shared/base.provider';
import { PlatformError, downloadMedia, expiresAt, formRequest, isVideoUrl, jsonRequest, platformRequest, uploadRequest } from '../shared/platform-http';

const FRIENDLY_ERRORS: Record<string, string> = {
  quotaExceeded: "This app has used up today's YouTube allowance. Try again tomorrow.",
  uploadLimitExceeded: 'Your channel has reached its upload limit for today. Try again tomorrow.',
  youtubeSignupRequired: 'This Google account has no YouTube channel yet. Create one on YouTube, then connect again.',
};

@Injectable()
export class YouTubeProvider extends BasePlatformProvider {
  readonly platform = SocialPlatform.YOUTUBE;
  protected readonly label = 'YouTube';
  protected readonly configKey = 'youtube';

  getAuthorizationUrl(state: string, redirectUri?: string): string {
    const { clientId, callbackUrl, scopes } = this.credentials(redirectUri);
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId, redirect_uri: callbackUrl, response_type: 'code', scope: scopes.join(' '), access_type: 'offline', prompt: 'consent', state,
    })}`;
  }

  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'authorization_code', code, redirect_uri: this.credentials(redirectUri).callbackUrl });
  }

  async refreshToken(refreshToken: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private async toTokens(fields: Record<string, string>): Promise<TokenResult> {
    const { clientId, clientSecret } = this.credentials();
    const { data } = await platformRequest(this.label, 'https://oauth2.googleapis.com/token', formRequest({ ...fields, client_id: clientId, client_secret: clientSecret }));
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenExpiresAt: expiresAt(data.expires_in), scopes: data.scope?.split(' ') };
  }

  async getAccount(accessToken: string): Promise<SocialProfile> {
    const { data } = await this.call('https://youtube.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', jsonRequest(accessToken));
    const channel = data.items?.[0];
    if (!channel) throw new PlatformError(FRIENDLY_ERRORS.youtubeSignupRequired);
    const { snippet, statistics } = channel;
    return {
      platformAccountId: channel.id,
      accountName: snippet.title,
      username: snippet.customUrl?.replace(/^@/, ''),
      profilePictureUrl: snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url,
      followersCount: statistics?.hiddenSubscriberCount ? undefined : Number(statistics?.subscriberCount) || 0,
    };
  }

  private async call(url: string, init: RequestInit) {
    try {
      return await platformRequest(this.label, url, init);
    } catch (error) {
      if (error instanceof PlatformError && error.code && FRIENDLY_ERRORS[error.code]) throw new PlatformError(FRIENDLY_ERRORS[error.code], { status: error.httpStatus, code: error.code });
      throw error;
    }
  }

  protected async send(account: SocialAccountContext, post: PublishPostInput) {
    const [url, ...others] = post.mediaUrls ?? [];
    if (!url || others.length || !isVideoUrl(url)) throw new PlatformError('YouTube posts need exactly one video.');
    const { title, privacyStatus, madeForKids, containsSyntheticMedia, tags } = post.options ?? {};
    if (!title?.trim()) throw new PlatformError('Give the YouTube video a title.');
    if (typeof madeForKids !== 'boolean') throw new PlatformError('Choose whether the YouTube video is made for kids.');

    const { bytes, contentType } = await downloadMedia(url);
    const session = await this.call('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${account.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(bytes.byteLength), 'X-Upload-Content-Type': contentType,
      },
      body: JSON.stringify({
        snippet: { title: title.trim(), description: post.linkUrl && !post.content.includes(post.linkUrl) ? `${post.content}\n\n${post.linkUrl}` : post.content, ...(tags?.length ? { tags } : {}) },
        status: { privacyStatus: privacyStatus || 'private', selfDeclaredMadeForKids: madeForKids, ...(typeof containsSyntheticMedia === 'boolean' ? { containsSyntheticMedia } : {}) },
      }),
    });
    const uploadUrl = session.headers.get('location');
    if (!uploadUrl) throw new PlatformError('YouTube did not start the upload. Try again.', { transient: true });
    const { data } = await this.call(uploadUrl, uploadRequest('PUT', bytes, { Authorization: `Bearer ${account.accessToken}`, 'Content-Type': contentType }));
    return { id: data.id, url: `https://www.youtube.com/watch?v=${data.id}` };
  }
}
