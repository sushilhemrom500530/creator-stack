import { createHash } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { SocialPlatform } from '../../modules/social-accounts/schemas/social-account.schema';
import { LinkedInProvider, escapeLinkedInText } from './linkedin/linkedin.provider';
import { PinterestProvider } from './pinterest/pinterest.provider';
import { SocialAccountContext } from './social-provider.types';
import { TikTokProvider } from './tiktok/tiktok.provider';
import { xTextLength } from './x/x-text';
import { XProvider } from './x/x.provider';
import { YouTubeProvider } from './youtube/youtube.provider';
import { downloadMedia } from './shared/platform-http';

jest.mock('./shared/platform-http', () => {
  const actual = jest.requireActual('./shared/platform-http');
  // Same loop, without the real waiting.
  return { ...actual, pollUntil: (check: any, options: any) => actual.pollUntil(check, { ...options, everyMs: 1, forMs: 1000 }) };
});

interface Call { method: string; url: string; headers: Headers; body: any; }
type Reply = { status?: number; json?: unknown; headers?: Record<string, string>; bytes?: number; type?: string };
type Route = [match: string, reply: Reply | ((call: Call) => Reply)];

const calls: Call[] = [];
function platform(routes: Route[]) {
  calls.length = 0;
  global.fetch = jest.fn(async (input: any, init: any = {}) => {
    const call: Call = { method: init.method ?? 'GET', url: String(input), headers: new Headers(init.headers), body: init.body };
    calls.push(call);
    const route = routes.find(([match]) => `${call.method} ${call.url}`.includes(match));
    if (!route) throw new Error(`Unexpected request ${call.method} ${call.url}`);
    const reply = typeof route[1] === 'function' ? route[1](call) : route[1];
    const body = reply.bytes !== undefined ? new Uint8Array(reply.bytes) : reply.json === undefined ? null : JSON.stringify(reply.json);
    return new Response(body, { status: reply.status ?? 200, headers: { ...(reply.type ? { 'content-type': reply.type } : {}), ...reply.headers } });
  }) as any;
}
const sent = (match: string) => calls.filter((c) => `${c.method} ${c.url}`.includes(match));
const json = (match: string) => JSON.parse(sent(match)[0].body);

const credentials = { clientId: 'client', clientSecret: 'secret', callbackUrl: 'https://api.test/callback', scopes: ['one', 'two'] };
const config = new ConfigService({ social: { linkedin: credentials, twitter: credentials, youtube: credentials, tiktok: credentials, pinterest: credentials } });
const account = (name: SocialPlatform, metadata = {}): SocialAccountContext => ({ accountId: 'a', workspaceId: 'w', userId: 'u', platform: name, platformAccountId: 'me', accessToken: 'token', metadata });
const IMAGE = 'https://res.cloudinary.com/demo/image/upload/v1/one.jpg';
const VIDEO = 'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4';
const imageFile: Route = ['GET https://res.cloudinary.com/demo/image', { bytes: 10, type: 'image/jpeg' }];
const videoFile = (bytes: number): Route => ['GET https://res.cloudinary.com/demo/video', { bytes, type: 'video/mp4' }];
const realFetch = global.fetch;
afterAll(() => { global.fetch = realFetch; });

describe('loading media for upload', () => {
  it.each(['https://169.254.169.254/latest/meta-data', 'https://evil.example/a.jpg', 'http://res.cloudinary.com/a.jpg', 'https://res.cloudinary.com.evil.example/a.jpg', 'nonsense'])(
    'never requests %s', async (url) => {
      platform([]);
      await expect(downloadMedia(url)).rejects.toThrow(/media/i);
      expect(calls).toHaveLength(0);
    });

  it('refuses files over 100 MB from the announced size', async () => {
    platform([['GET https://res', { bytes: 1, headers: { 'content-length': String(101 * 1024 * 1024) } }]]);
    await expect(downloadMedia(VIDEO)).rejects.toThrow('larger than 100 MB');
  });
});

describe('every platform', () => {
  const all = [LinkedInProvider, XProvider, YouTubeProvider, TikTokProvider, PinterestProvider];

  it.each(all)('%p is unavailable without credentials', (Provider) => {
    const provider = new Provider(new ConfigService({ social: {} }));
    expect(provider.isConfigured()).toBe(false);
    expect(() => provider.getAuthorizationUrl('state')).toThrow('not available yet');
  });

  it.each(all)('%p asks for reconnection when the token is rejected', async (Provider) => {
    platform([imageFile, videoFile(10), ['', { status: 401, json: { error: { code: 'access_token_invalid', message: 'bad' } } }]]);
    const provider = new Provider(config);
    const media = provider instanceof YouTubeProvider || provider instanceof TikTokProvider ? [VIDEO] : [IMAGE];
    const result = await provider.publishPost(account(provider.platform), { content: 'Hi', mediaUrls: media, options: { title: 'T', madeForKids: false, privacyLevel: 'SELF_ONLY', boardId: 'b' } });
    expect(result).toMatchObject({ success: false, requiresReauth: true });
    expect(JSON.stringify(result)).not.toContain('token"');
  });

  it.each(all)('%p explains outages without blaming the connection', async (Provider) => {
    platform([imageFile, videoFile(10), ['', { status: 503 }]]);
    const provider = new Provider(config);
    const media = provider instanceof YouTubeProvider || provider instanceof TikTokProvider ? [VIDEO] : [IMAGE];
    const result = await provider.publishPost(account(provider.platform), { content: 'Hi', mediaUrls: media, options: { title: 'T', madeForKids: false, privacyLevel: 'SELF_ONLY', boardId: 'b' } });
    expect(result.success).toBe(false);
    expect(result.requiresReauth).toBe(false);
    expect(result.errorMessage).toMatch(/having a problem/);
  });
});

describe('LinkedIn', () => {
  const provider = new LinkedInProvider(config);
  const created: Route = ['POST https://api.linkedin.com/rest/posts', { status: 201, headers: { 'x-restli-id': 'urn:li:share:1' } }];

  it('escapes markup characters and keeps hashtags', () => {
    expect(escapeLinkedInText('Save (20%) #deal # a_b @me')).toBe('Save \\(20%\\) #deal \\# a\\_b \\@me');
  });

  it('posts text with the required headers and returns the link', async () => {
    platform([created]);
    const result = await provider.publishPost(account(SocialPlatform.LINKEDIN), { content: 'Hello', linkUrl: 'https://a.test' });
    expect(result).toMatchObject({ success: true, platformPostId: 'urn:li:share:1', platformPostUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1/' });
    expect(json('/rest/posts')).toMatchObject({ author: 'urn:li:person:me', commentary: 'Hello\n\nhttps://a.test', lifecycleState: 'PUBLISHED' });
    expect(json('/rest/posts').content).toBeUndefined();
    expect(calls[0].headers.get('linkedin-version')).toMatch(/^\d{6}$/);
    expect(calls[0].headers.get('x-restli-protocol-version')).toBe('2.0.0');
  });

  it('uploads each photo and posts them together', async () => {
    let n = 0;
    platform([imageFile, ['images?action=initializeUpload', () => ({ json: { value: { uploadUrl: 'https://upload.test/i', image: `urn:li:image:${++n}` } } })], ['PUT https://upload.test/i', { status: 201 }], created]);
    await provider.publishPost(account(SocialPlatform.LINKEDIN), { content: 'x', mediaUrls: [IMAGE, IMAGE] });
    expect(json('/rest/posts').content).toEqual({ multiImage: { images: [{ id: 'urn:li:image:1' }, { id: 'urn:li:image:2' }] } });
  });

  it('uploads a video in the given parts, in order, and waits until it is ready', async () => {
    let checks = 0;
    platform([
      videoFile(10),
      ['videos?action=initializeUpload', { json: { value: { video: 'urn:li:video:9', uploadToken: '', uploadInstructions: [{ firstByte: 0, lastByte: 5, uploadUrl: 'https://upload.test/0' }, { firstByte: 6, lastByte: 9, uploadUrl: 'https://upload.test/1' }] } } }],
      ['PUT https://upload.test/', (c) => ({ headers: { etag: `"part${c.url.slice(-1)}"` } })],
      ['videos?action=finalizeUpload', {}],
      ['GET https://api.linkedin.com/rest/videos/', () => ({ json: { status: ++checks < 3 ? 'PROCESSING' : 'AVAILABLE' } })],
      created,
    ]);
    const result = await provider.publishPost(account(SocialPlatform.LINKEDIN), { content: 'x', mediaUrls: [VIDEO] });
    expect(result.success).toBe(true);
    expect(sent('PUT').map((c) => c.body.byteLength)).toEqual([6, 4]);
    expect(json('finalizeUpload').finalizeUploadRequest.uploadedPartIds).toEqual(['part0', 'part1']);
    expect(checks).toBe(3);
  });

  it('posts nothing when the video cannot be processed', async () => {
    platform([videoFile(4), ['initializeUpload', { json: { value: { video: 'v', uploadInstructions: [] } } }], ['finalizeUpload', {}], ['GET https://api.linkedin.com/rest/videos/', { json: { status: 'PROCESSING_FAILED' } }]]);
    expect((await provider.publishPost(account(SocialPlatform.LINKEDIN), { content: 'x', mediaUrls: [VIDEO] })).errorMessage).toMatch(/could not process/);
    expect(sent('/rest/posts')).toHaveLength(0);
  });
});

describe('X', () => {
  const provider = new XProvider(config);
  const tweet: Route = ['POST https://api.x.com/2/tweets', { status: 201, json: { data: { id: '77' } } }];

  it.each([['hello', 5], ['https://example.com/a/very/long/path/that/goes/on', 23], ['😀', 2], ['👨‍👩‍👧', 2], ['日本', 4], ['1#', 2], ['é', 1]])('counts %s as %i', (text, length) => expect(xTextLength(text)).toBe(length));

  it('uses a code challenge that matches the verifier sent in the callback', async () => {
    const challenge = new URL(provider.getAuthorizationUrl('signed-state')).searchParams.get('code_challenge');
    platform([['POST https://api.x.com/2/oauth2/token', { json: { access_token: 'a', refresh_token: 'r', expires_in: 7200 } }]]);
    const tokens = await provider.exchangeCode('code', undefined, 'signed-state');
    const verifier = new URLSearchParams(calls[0].body).get('code_verifier')!;
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
    expect(calls[0].headers.get('authorization')).toBe(`Basic ${Buffer.from('client:secret').toString('base64')}`);
    expect(tokens.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 7_000_000);
  });

  it('uploads a video in numbered segments and attaches it', async () => {
    platform([
      videoFile(9 * 1024 * 1024),
      ['upload/initialize', { json: { data: { id: 'm1' } } }], ['upload/m1/append', { status: 204 }],
      ['upload/m1/finalize', { json: { data: { id: 'm1', processing_info: { state: 'pending' } } } }],
      ['command=STATUS', { json: { data: { processing_info: { state: 'succeeded' } } } }], tweet,
    ]);
    const result = await provider.publishPost(account(SocialPlatform.X, { username: 'acme' }), { content: 'Clip', mediaUrls: [VIDEO] });
    expect(result).toMatchObject({ success: true, platformPostUrl: 'https://x.com/acme/status/77' });
    expect(json('initialize')).toEqual({ media_type: 'video/mp4', total_bytes: 9 * 1024 * 1024, media_category: 'tweet_video' });
    expect(sent('/append').map((c) => c.body.get('segment_index'))).toEqual(['0', '1', '2']);
    expect(json('/2/tweets')).toEqual({ text: 'Clip', media: { media_ids: ['m1'] } });
  });

  it('rejects text that only exceeds the limit once the link is added', async () => {
    platform([tweet]);
    const result = await provider.publishPost(account(SocialPlatform.X), { content: 'a'.repeat(270), linkUrl: 'https://a.test' });
    expect(result.errorMessage).toMatch(/too long/);
    expect(calls).toHaveLength(0);
  });
});

describe('YouTube', () => {
  const provider = new YouTubeProvider(config);
  const options = { title: 'My video', privacyStatus: 'unlisted', madeForKids: false };

  it('asks Google for offline access so the connection can be renewed', () => {
    const params = new URL(provider.getAuthorizationUrl('s')).searchParams;
    expect([params.get('access_type'), params.get('prompt')]).toEqual(['offline', 'consent']);
  });

  it('uploads through a resumable session with the chosen settings', async () => {
    platform([videoFile(12), ['uploadType=resumable', { headers: { location: 'https://upload.test/session' } }], ['PUT https://upload.test/session', { status: 201, json: { id: 'vid' } }]]);
    const result = await provider.publishPost(account(SocialPlatform.YOUTUBE), { content: 'About', mediaUrls: [VIDEO], options });
    expect(result).toMatchObject({ success: true, platformPostUrl: 'https://www.youtube.com/watch?v=vid' });
    expect(json('uploadType=resumable')).toEqual({ snippet: { title: 'My video', description: 'About' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false } });
  });

  it('explains a used-up quota in plain words', async () => {
    platform([videoFile(12), ['uploadType=resumable', { status: 403, json: { error: { code: 403, message: 'quota', errors: [{ reason: 'quotaExceeded' }] } } }]]);
    expect((await provider.publishPost(account(SocialPlatform.YOUTUBE), { content: 'x', mediaUrls: [VIDEO], options })).errorMessage).toMatch(/Try again tomorrow/);
  });

  it('explains a Google account without a channel', async () => {
    platform([['channels', { json: { items: [] } }]]);
    await expect(provider.getAccount('t')).rejects.toThrow(/no YouTube channel/);
  });
});

describe('TikTok', () => {
  const provider = new TikTokProvider(config);
  const ok = (data: unknown): Reply => ({ json: { data, error: { code: 'ok' } } });
  const creator: Route = ['creator_info', ok({ privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'], duet_disabled: true })];

  it('reports a failure that arrives with HTTP 200', async () => {
    platform([['creator_info', { json: { error: { code: 'spam_risk_too_many_posts', message: 'raw' } } }]]);
    const result = await provider.publishPost(account(SocialPlatform.TIKTOK), { content: 'x', mediaUrls: [VIDEO], options: { privacyLevel: 'SELF_ONLY' } });
    expect(result.errorMessage).toMatch(/Try again tomorrow/);
  });

  it('sends a large video in chunks that cover every byte once', async () => {
    const size = 70 * 1024 * 1024 + 5;
    platform([creator, videoFile(size), ['video/init', ok({ publish_id: 'p', upload_url: 'https://upload.test/t' })], ['PUT https://upload.test/t', { status: 206 }], ['status/fetch', ok({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [123] })]]);
    const result = await provider.publishPost(account(SocialPlatform.TIKTOK), { content: 'x', mediaUrls: [VIDEO], options: { privacyLevel: 'PUBLIC_TO_EVERYONE', allowDuet: true, allowComment: true } });
    expect(result).toMatchObject({ success: true, platformPostId: '123' });
    const { post_info, source_info } = json('video/init');
    expect(source_info).toMatchObject({ video_size: size, total_chunk_count: 2 });
    expect(post_info).toMatchObject({ disable_duet: true, disable_comment: false, disable_stitch: true });
    const ranges = sent('PUT').map((c) => c.headers.get('content-range')!.match(/(\d+)-(\d+)\/(\d+)/)!.slice(1).map(Number));
    expect(ranges[0][0]).toBe(0);
    expect(ranges[1][0]).toBe(ranges[0][1] + 1);
    expect(ranges[1][1]).toBe(size - 1);
  });

  it('warns about double posting when processing takes too long', async () => {
    platform([creator, videoFile(5), ['video/init', ok({ publish_id: 'p', upload_url: 'https://upload.test/t' })], ['PUT', { status: 201 }], ['status/fetch', ok({ status: 'PROCESSING_UPLOAD' })]]);
    expect((await provider.publishPost(account(SocialPlatform.TIKTOK), { content: 'x', mediaUrls: [VIDEO], options: { privacyLevel: 'SELF_ONLY' } })).errorMessage).toMatch(/not posted twice/);
  });
});

describe('Pinterest', () => {
  const provider = new PinterestProvider(config);
  const pin: Route = ['POST https://api.pinterest.com/v5/pins', { status: 201, json: { id: '5' } }];

  it('loads boards from every page', async () => {
    platform([['bookmark=next', { json: { items: [{ id: '2', name: 'B' }] } }], ['/boards', { json: { items: [{ id: '1', name: 'A' }], bookmark: 'next' } }]]);
    expect(await provider.getPublishOptions(account(SocialPlatform.PINTEREST))).toEqual({ boards: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }] });
  });

  it('creates photo, carousel and video Pins', async () => {
    platform([pin]);
    await provider.publishPost(account(SocialPlatform.PINTEREST), { content: 'd', linkUrl: 'https://a.test', mediaUrls: [IMAGE], options: { boardId: 'b' } });
    expect(json('/pins')).toEqual({ board_id: 'b', description: 'd', link: 'https://a.test', media_source: { source_type: 'image_url', url: IMAGE } });
    platform([pin]);
    await provider.publishPost(account(SocialPlatform.PINTEREST), { content: 'd', mediaUrls: [IMAGE, IMAGE], options: { boardId: 'b' } });
    expect(json('/pins').media_source.items).toHaveLength(2);
    platform([videoFile(5), ['POST https://api.pinterest.com/v5/media', { json: { media_id: 'm', upload_url: 'https://upload.test/p', upload_parameters: { key: 'k' } } }], ['POST https://upload.test/p', { status: 204 }], ['GET https://api.pinterest.com/v5/media/m', { json: { status: 'succeeded' } }], pin]);
    await provider.publishPost(account(SocialPlatform.PINTEREST), { content: 'd', mediaUrls: [VIDEO], options: { boardId: 'b' } });
    expect(json('/pins').media_source).toEqual({ source_type: 'video_id', media_id: 'm', cover_image_url: VIDEO.replace('.mp4', '.jpg') });
    expect(sent('POST https://upload.test/p')[0].headers.get('authorization')).toBeNull();
  });
});
