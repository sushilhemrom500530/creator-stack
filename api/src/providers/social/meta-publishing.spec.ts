import { ConfigService } from '@nestjs/config';
import { SocialPlatform } from '../../modules/social-accounts/schemas/social-account.schema';
import { InstagramClient } from './instagram/instagram.client';
import { InstagramProvider } from './instagram/instagram.provider';
import { ThreadsClient } from './threads/threads.client';
import { ThreadsProvider } from './threads/threads.provider';

const PHOTO = 'https://res.cloudinary.com/demo/image/upload/a.jpg';
const VIDEO = 'https://res.cloudinary.com/demo/video/upload/b'; // no extension: Cloudinary addresses may not have one
const config = new ConfigService({ social: { meta: { graphVersion: 'v21.0' } } });
const originalFetch = global.fetch;
let created: Array<Record<string, string>>;
let statusOf: (id: string) => object;

beforeEach(() => {
  created = [];
  statusOf = () => ({ status_code: 'FINISHED', status: 'FINISHED' });
  global.fetch = jest.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const answer = (json: unknown) => new Response(JSON.stringify(json));
    if (url.pathname.endsWith('/media') || url.pathname.endsWith('/threads')) {
      const { access_token, ...fields } = Object.fromEntries(new URLSearchParams(init.body));
      created.push(fields);
      return answer({ id: `c${created.length}` });
    }
    if (url.pathname.endsWith('_publish')) return answer({ id: 'post1' });
    if (url.searchParams.get('fields') === 'permalink') return answer({ permalink: 'https://social.example/post1' });
    return answer(statusOf(url.pathname.split('/').pop()!));
  }) as any;
});
afterAll(() => { global.fetch = originalFetch; });

const instagram = (oauth: any = {}) => new InstagramProvider(oauth, new InstagramClient(config), {} as any, config);
const threads = () => new ThreadsProvider({} as any, new ThreadsClient());
const account = { platformAccountId: '1', accessToken: 't', platform: SocialPlatform.INSTAGRAM } as any;

describe('Instagram publishing', () => {
  it('publishes one photo, and one video as a reel', async () => {
    expect(await instagram().publishPost(account, { content: 'Hi', mediaUrls: [PHOTO] })).toMatchObject({ success: true, platformPostUrl: 'https://social.example/post1' });
    await instagram().publishPost(account, { content: 'Hi', mediaUrls: [VIDEO] });
    expect(created).toEqual([{ image_url: PHOTO, caption: 'Hi' }, { media_type: 'REELS', video_url: VIDEO, caption: 'Hi' }]);
  });

  it('publishes every file as a carousel, in order, with the caption on the carousel', async () => {
    await instagram().publishPost(account, { content: 'Hi', mediaUrls: [PHOTO, VIDEO] });
    expect(created).toEqual([
      { image_url: PHOTO, is_carousel_item: 'true' }, { media_type: 'VIDEO', video_url: VIDEO, is_carousel_item: 'true' },
      { media_type: 'CAROUSEL', children: 'c1,c2', caption: 'Hi' },
    ]);
  });

  it('publishes nothing when one item of a carousel fails', async () => {
    statusOf = (id) => ({ status_code: id === 'c2' ? 'ERROR' : 'FINISHED' });
    expect(await instagram().publishPost(account, { content: 'Hi', mediaUrls: [PHOTO, VIDEO] })).toMatchObject({ success: false });
    expect(created).toHaveLength(2);
  });

  const linked = ['1', '2'].map((id) => ({ page: { id: `p${id}`, name: 'Page', access_token: `token${id}` }, instagramAccount: { id, username: `user${id}` } }));
  const oauth = { exchangeCodeForShortLivedToken: async () => ({ access_token: 's' }), exchangeForLongLivedUserToken: async () => ({ access_token: 'l' }), fetchLinkedInstagramAccounts: async () => linked };

  it('connects every shared account with its own token, and refreshes the right one', async () => {
    const result = await instagram(oauth).exchangeCode('code');
    expect([result, ...result.additionalAccounts!].map((r) => [r.profile!.platformAccountId, r.accessToken])).toEqual([['1', 'token1'], ['2', 'token2']]);
    expect((await instagram(oauth).refreshToken('l', { platformAccountId: '2' })).accessToken).toBe('token2');
    await expect(instagram(oauth).refreshToken('l', { platformAccountId: '3' })).rejects.toThrow('no longer linked');
  });
});

describe('Threads publishing', () => {
  it('publishes text with a link, single media and carousels', async () => {
    await threads().publishPost(account, { content: 'Hi', linkUrl: 'https://a.example' });
    await threads().publishPost(account, { content: '', mediaUrls: [VIDEO] });
    await threads().publishPost(account, { content: 'Two', mediaUrls: [PHOTO, VIDEO] });
    expect(created).toEqual([
      { media_type: 'TEXT', text: 'Hi', link_attachment: 'https://a.example' }, { media_type: 'VIDEO', video_url: VIDEO },
      { media_type: 'IMAGE', image_url: PHOTO, is_carousel_item: 'true' }, { media_type: 'VIDEO', video_url: VIDEO, is_carousel_item: 'true' },
      { media_type: 'CAROUSEL', children: 'c3,c4', text: 'Two' },
    ]);
  });
});
