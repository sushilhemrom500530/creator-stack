import { createHash, createHmac } from 'crypto';
import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { PublishPostInput, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { BasePlatformProvider } from '../shared/base.provider';
import { PlatformError, downloadMedia, expiresAt, formRequest, isVideoUrl, jsonRequest, platformRequest, pollUntil, uploadRequest } from '../shared/platform-http';
import { X_MAX_LENGTH, xTextLength } from './x-text';

const API = 'https://api.x.com/2';
const SEGMENT_BYTES = 4 * 1024 * 1024;

@Injectable()
export class XProvider extends BasePlatformProvider {
  readonly platform = SocialPlatform.X;
  protected readonly label = 'X';
  protected readonly configKey = 'twitter';

  /** PKCE secret, recomputed from the signed state in the callback so nothing has to be stored in between. */
  private verifier(state: string, clientSecret: string): string {
    return createHmac('sha256', clientSecret).update(`x-pkce:${state}`).digest('base64url');
  }

  getAuthorizationUrl(state: string, redirectUri?: string): string {
    const { clientId, clientSecret, callbackUrl, scopes } = this.credentials(redirectUri);
    return `https://x.com/i/oauth2/authorize?${new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: callbackUrl, scope: scopes.join(' '), state,
      code_challenge: createHash('sha256').update(this.verifier(state, clientSecret)).digest('base64url'), code_challenge_method: 'S256',
    })}`;
  }

  async exchangeCode(code: string, redirectUri?: string, state = ''): Promise<TokenResult> {
    const { clientSecret, callbackUrl } = this.credentials(redirectUri);
    return this.toTokens({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl, code_verifier: this.verifier(state, clientSecret) });
  }

  /** Access tokens last two hours and every refresh token works once, so the new one must be stored. */
  async refreshToken(refreshToken: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private async toTokens(fields: Record<string, string>): Promise<TokenResult> {
    const { clientId, clientSecret } = this.credentials();
    const { data } = await platformRequest(this.label, `${API}/oauth2/token`, formRequest({ ...fields, client_id: clientId }, { id: clientId, secret: clientSecret }));
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenExpiresAt: expiresAt(data.expires_in), scopes: data.scope?.split(' ') };
  }

  async getAccount(accessToken: string): Promise<SocialProfile> {
    const { data } = await platformRequest(this.label, `${API}/users/me?user.fields=profile_image_url,public_metrics`, jsonRequest(accessToken));
    const user = data.data;
    if (!user?.id) throw new PlatformError('X did not return your profile. Try connecting again.');
    return { platformAccountId: user.id, accountName: user.name, username: user.username, profilePictureUrl: user.profile_image_url, followersCount: user.public_metrics?.followers_count, metadata: { username: user.username } };
  }

  protected async send(account: SocialAccountContext, post: PublishPostInput) {
    const text = post.linkUrl && !post.content.includes(post.linkUrl) ? `${post.content}\n${post.linkUrl}` : post.content;
    if (xTextLength(text) > X_MAX_LENGTH) throw new PlatformError(`This post is too long for X (${xTextLength(text)} of ${X_MAX_LENGTH} characters, including the link).`);
    const media = post.mediaUrls ?? [];
    if (media.length > 4) throw new PlatformError('X posts can have up to 4 photos, or one video.');
    if (media.length > 1 && media.some(isVideoUrl)) throw new PlatformError('X posts can have up to 4 photos, or one video, not both.');

    const mediaIds: string[] = [];
    for (const url of media) mediaIds.push(await this.upload(account.accessToken, url));
    const { data } = await platformRequest(this.label, `${API}/tweets`, jsonRequest(account.accessToken, { text, ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}) }));
    const id: string = data.data.id;
    return { id, url: account.metadata?.username ? `https://x.com/${account.metadata.username}/status/${id}` : `https://x.com/i/web/status/${id}` };
  }

  private async upload(token: string, url: string): Promise<string> {
    const { bytes, contentType } = await downloadMedia(url);
    const category = contentType.startsWith('video/') ? 'tweet_video' : contentType === 'image/gif' ? 'tweet_gif' : 'tweet_image';
    const { data: started } = await platformRequest(this.label, `${API}/media/upload/initialize`, jsonRequest(token, { media_type: contentType, total_bytes: bytes.byteLength, media_category: category }));
    const id: string = started.data.id;
    for (let index = 0; index * SEGMENT_BYTES < bytes.byteLength; index++) {
      const form = new FormData();
      form.set('segment_index', String(index));
      form.set('media', new Blob([bytes.slice(index * SEGMENT_BYTES, (index + 1) * SEGMENT_BYTES)], { type: contentType }));
      await platformRequest(this.label, `${API}/media/upload/${id}/append`, uploadRequest('POST', form, { Authorization: `Bearer ${token}` }));
    }
    const { data: finished } = await platformRequest(this.label, `${API}/media/upload/${id}/finalize`, jsonRequest(token, undefined, 'POST'));
    let processing = finished.data?.processing_info;
    if (processing && processing.state !== 'succeeded') {
      await pollUntil(async () => {
        const { data } = await platformRequest(this.label, `${API}/media/upload?command=STATUS&media_id=${id}`, jsonRequest(token));
        processing = data.data?.processing_info;
        if (processing?.state === 'failed') throw new PlatformError('X could not process this file. Use an MP4 video of up to 2 minutes 20 seconds, or a JPG, PNG or GIF.');
        return !processing || processing.state === 'succeeded' ? true : undefined;
      }, { timeoutMessage: 'X is taking too long to process this file. Nothing was posted; try again in a few minutes.' });
    }
    return id;
  }

  async deletePost(account: SocialAccountContext, postId: string): Promise<void> {
    await platformRequest(this.label, `${API}/tweets/${encodeURIComponent(postId)}`, jsonRequest(account.accessToken, undefined, 'DELETE'));
  }
}
