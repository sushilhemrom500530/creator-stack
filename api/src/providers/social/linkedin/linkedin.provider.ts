import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { PublishPostInput, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { BasePlatformProvider } from '../shared/base.provider';
import { PlatformError, downloadMedia, expiresAt, formRequest, isVideoUrl, jsonRequest, platformRequest, pollUntil, uploadRequest } from '../shared/platform-http';

const API = 'https://api.linkedin.com';
/** LinkedIn retires each version after about a year: https://learn.microsoft.com/linkedin/marketing/versioning */
const DEFAULT_VERSION = '202611';

/** LinkedIn's "little text" format treats these as markup unless escaped. `#tag` stays as it is, so hashtags keep working. */
export function escapeLinkedInText(text: string): string {
  return text.replace(/[\\|{}@[\]()<>*_~]/g, '\\$&').replace(/#(?![\p{L}\p{N}])/gu, '\\#');
}

@Injectable()
export class LinkedInProvider extends BasePlatformProvider {
  readonly platform = SocialPlatform.LINKEDIN;
  protected readonly label = 'LinkedIn';
  protected readonly configKey = 'linkedin';

  getAuthorizationUrl(state: string, redirectUri?: string): string {
    const { clientId, callbackUrl, scopes } = this.credentials(redirectUri);
    return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: callbackUrl, scope: scopes.join(' '), state })}`;
  }

  async exchangeCode(code: string, redirectUri?: string): Promise<TokenResult> {
    const { clientId, clientSecret, callbackUrl } = this.credentials(redirectUri);
    return this.toTokens({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: callbackUrl });
  }

  /** Only apps LinkedIn has approved for it receive refresh tokens; everyone else reconnects after 60 days. */
  async refreshToken(refreshToken: string): Promise<TokenResult> {
    const { clientId, clientSecret } = this.credentials();
    return this.toTokens({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
  }

  private async toTokens(fields: Record<string, string>): Promise<TokenResult> {
    const { data } = await platformRequest(this.label, 'https://www.linkedin.com/oauth/v2/accessToken', formRequest(fields));
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenExpiresAt: expiresAt(data.expires_in), scopes: data.scope?.split(/[ ,]+/) };
  }

  async getAccount(accessToken: string): Promise<SocialProfile> {
    const { data } = await platformRequest(this.label, `${API}/v2/userinfo`, jsonRequest(accessToken));
    if (!data.sub) throw new PlatformError('LinkedIn did not return your profile. Try connecting again.');
    return { platformAccountId: data.sub, accountName: data.name || 'LinkedIn member', profilePictureUrl: data.picture, metadata: { authorUrn: `urn:li:person:${data.sub}` } };
  }

  private request(token: string, body?: unknown, method?: string): RequestInit {
    const init = jsonRequest(token, body, method);
    return { ...init, headers: { ...init.headers, 'X-Restli-Protocol-Version': '2.0.0', 'Linkedin-Version': process.env.LINKEDIN_API_VERSION || DEFAULT_VERSION } };
  }

  protected async send(account: SocialAccountContext, post: PublishPostInput) {
    const author = account.metadata?.authorUrn || `urn:li:person:${account.platformAccountId}`;
    const media = post.mediaUrls ?? [];
    let content: Record<string, unknown> | undefined;
    if (media.some(isVideoUrl)) {
      if (media.length > 1) throw new PlatformError('LinkedIn posts can have one video, or up to 20 photos, not both.');
      content = { media: { id: await this.uploadVideo(account.accessToken, author, media[0]) } };
    } else if (media.length === 1) {
      content = { media: { id: await this.uploadImage(account.accessToken, author, media[0]) } };
    } else if (media.length > 1) {
      const images: { id: string }[] = [];
      for (const url of media) images.push({ id: await this.uploadImage(account.accessToken, author, url) });
      content = { multiImage: { images } };
    }

    const { headers } = await platformRequest(this.label, `${API}/rest/posts`, this.request(account.accessToken, {
      author,
      commentary: escapeLinkedInText(post.linkUrl && !post.content.includes(post.linkUrl) ? `${post.content}\n\n${post.linkUrl}` : post.content),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }));
    const id = headers.get('x-restli-id') ?? '';
    return { id, url: id ? `https://www.linkedin.com/feed/update/${id}/` : undefined };
  }

  private async uploadImage(token: string, owner: string, url: string): Promise<string> {
    const { bytes } = await downloadMedia(url);
    const { data } = await platformRequest(this.label, `${API}/rest/images?action=initializeUpload`, this.request(token, { initializeUploadRequest: { owner } }));
    await platformRequest(this.label, data.value.uploadUrl, uploadRequest('PUT', bytes, { Authorization: `Bearer ${token}` }));
    return data.value.image;
  }

  private async uploadVideo(token: string, owner: string, url: string): Promise<string> {
    const { bytes } = await downloadMedia(url);
    const { data } = await platformRequest(this.label, `${API}/rest/videos?action=initializeUpload`, this.request(token, {
      initializeUploadRequest: { owner, fileSizeBytes: bytes.byteLength, uploadCaptions: false, uploadThumbnail: false },
    }));
    const { video, uploadToken, uploadInstructions } = data.value;
    const uploadedPartIds: string[] = [];
    for (const part of uploadInstructions) {
      const { headers } = await platformRequest(this.label, part.uploadUrl, uploadRequest('PUT', bytes.slice(part.firstByte, part.lastByte + 1), { 'Content-Type': 'application/octet-stream' }));
      uploadedPartIds.push((headers.get('etag') ?? '').replace(/^"|"$/g, ''));
    }
    await platformRequest(this.label, `${API}/rest/videos?action=finalizeUpload`, this.request(token, { finalizeUploadRequest: { video, uploadToken: uploadToken ?? '', uploadedPartIds } }));
    await pollUntil(async () => {
      const { data: state } = await platformRequest(this.label, `${API}/rest/videos/${encodeURIComponent(video)}`, this.request(token));
      if (state.status === 'PROCESSING_FAILED') throw new PlatformError('LinkedIn could not process this video. Use an MP4 between 3 seconds and 30 minutes long.');
      return state.status === 'AVAILABLE' ? true : undefined;
    }, { timeoutMessage: 'LinkedIn is taking too long to process this video. Nothing was posted; try again in a few minutes.' });
    return video;
  }

  async deletePost(account: SocialAccountContext, postId: string): Promise<void> {
    await platformRequest(this.label, `${API}/rest/posts/${encodeURIComponent(postId)}`, this.request(account.accessToken, undefined, 'DELETE'));
  }
}
