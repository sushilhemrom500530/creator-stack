import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { PublishOptions, PublishPostInput, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { BasePlatformProvider } from '../shared/base.provider';
import { PlatformError, downloadMedia, expiresAt, formRequest, isVideoUrl, jsonRequest, platformRequest, pollUntil, uploadRequest } from '../shared/platform-http';

const API = 'https://api.pinterest.com/v5';
const MAX_BOARD_PAGES = 10;

/** Cloudinary serves a frame of a video as an image when asked for .jpg; Pinterest requires a cover. */
const videoCover = (url: string) => url.replace(/\.[a-z0-9]+(\?.*)?$/i, '.jpg');

@Injectable()
export class PinterestProvider extends BasePlatformProvider {
  readonly platform = SocialPlatform.PINTEREST;
  protected readonly label = 'Pinterest';
  protected readonly configKey = 'pinterest';

  getAuthorizationUrl(state: string, redirectUri?: string): string {
    const { clientId, callbackUrl, scopes } = this.credentials(redirectUri);
    return `https://www.pinterest.com/oauth/?${new URLSearchParams({ client_id: clientId, redirect_uri: callbackUrl, response_type: 'code', scope: scopes.join(','), state })}`;
  }

  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'authorization_code', code, redirect_uri: this.credentials(redirectUri).callbackUrl });
  }

  async refreshToken(refreshToken: string): Promise<TokenResult> {
    return this.toTokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private async toTokens(fields: Record<string, string>): Promise<TokenResult> {
    const { clientId, clientSecret } = this.credentials();
    const { data } = await platformRequest(this.label, `${API}/oauth/token`, formRequest(fields, { id: clientId, secret: clientSecret }));
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenExpiresAt: expiresAt(data.expires_in), scopes: data.scope?.split(/[ ,]+/) };
  }

  async getAccount(accessToken: string): Promise<SocialProfile> {
    const { data } = await platformRequest(this.label, `${API}/user_account`, jsonRequest(accessToken));
    if (!data.username) throw new PlatformError('Pinterest did not return your profile. Try connecting again.');
    return { platformAccountId: String(data.id ?? data.username), accountName: data.business_name || data.username, username: data.username, profilePictureUrl: data.profile_image, followersCount: data.follower_count };
  }

  async getPublishOptions(account: SocialAccountContext): Promise<PublishOptions> {
    const boards: { id: string; name: string }[] = [];
    let bookmark: string | undefined;
    for (let page = 0; page < MAX_BOARD_PAGES; page++) {
      const { data } = await platformRequest(this.label, `${API}/boards?${new URLSearchParams({ page_size: '100', ...(bookmark ? { bookmark } : {}) })}`, jsonRequest(account.accessToken));
      boards.push(...(data.items ?? []).map((board: { id: string; name: string }) => ({ id: board.id, name: board.name })));
      bookmark = data.bookmark;
      if (!bookmark) break;
    }
    return { boards };
  }

  protected async send(account: SocialAccountContext, post: PublishPostInput) {
    const { boardId, title } = post.options ?? {};
    const media = post.mediaUrls ?? [];
    if (!boardId) throw new PlatformError('Choose a Pinterest board.');
    if (!media.length) throw new PlatformError('Pinterest needs at least one photo or a video.');
    const hasVideo = media.some(isVideoUrl);
    if (hasVideo ? media.length > 1 : media.length > 5) throw new PlatformError('A Pin can have up to 5 photos, or one video.');

    const source = hasVideo
      ? { source_type: 'video_id', media_id: await this.uploadVideo(account.accessToken, media[0]), cover_image_url: videoCover(media[0]) }
      : media.length === 1
        ? { source_type: 'image_url', url: media[0] }
        : { source_type: 'multiple_image_urls', items: media.map((url) => ({ url })) };
    const { data } = await platformRequest(this.label, `${API}/pins`, jsonRequest(account.accessToken, {
      board_id: boardId, description: post.content, ...(title?.trim() ? { title: title.trim() } : {}), ...(post.linkUrl ? { link: post.linkUrl } : {}), media_source: source,
    }));
    return { id: data.id, url: `https://www.pinterest.com/pin/${data.id}/` };
  }

  private async uploadVideo(token: string, url: string): Promise<string> {
    const { bytes, contentType } = await downloadMedia(url);
    const { data } = await platformRequest(this.label, `${API}/media`, jsonRequest(token, { media_type: 'video' }));
    const form = new FormData();
    for (const [key, value] of Object.entries(data.upload_parameters ?? {})) form.set(key, String(value));
    form.set('file', new Blob([bytes], { type: contentType }), 'video.mp4');
    await platformRequest(this.label, data.upload_url, uploadRequest('POST', form));
    await pollUntil(async () => {
      const { data: state } = await platformRequest(this.label, `${API}/media/${encodeURIComponent(data.media_id)}`, jsonRequest(token));
      if (state.status === 'failed') throw new PlatformError('Pinterest could not process this video. Try another file.');
      return state.status === 'succeeded' ? true : undefined;
    }, { timeoutMessage: 'Pinterest is taking too long to process this video. Nothing was posted; try again in a few minutes.' });
    return data.media_id;
  }

  async deletePost(account: SocialAccountContext, postId: string): Promise<void> {
    await platformRequest(this.label, `${API}/pins/${encodeURIComponent(postId)}`, jsonRequest(account.accessToken, undefined, 'DELETE'));
  }
}
