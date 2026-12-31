import * as crypto from 'crypto';
import { ConfigService } from '@nestjs/config';
import { FacebookClient } from './facebook.client';
import { FacebookGraphError } from './facebook.errors';

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as unknown as Response;
}

describe('FacebookClient', () => {
  const appSecret = 'unit-test-secret';
  const config = {
    get: (key: string) =>
      ({ 'social.meta.graphVersion': 'v21.0', 'social.meta.appSecret': appSecret } as Record<string, string>)[key],
  } as unknown as ConfigService;

  let client: FacebookClient;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    client = new FacebookClient(config);
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  it('retains Page views when the separate like-reaction metric is denied', async () => {
    fetchMock.mockImplementation(async (input: string) => new URL(input).searchParams.get('metric') === 'page_actions_post_reactions_like_total'
      ? jsonResponse({ error: { code: 100, message: 'Metric unavailable' } }, false, 400)
      : jsonResponse({ data: [{ name: 'page_media_view', values: [{ value: 42 }] }] }));
    expect(await client.getPageInsights('PAGE', 'TOKEN', 100, 200)).toEqual({ data: [{ name: 'page_media_view', values: [{ value: 42 }] }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends the token with an appsecret_proof and a JSON body when publishing to the feed', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: '123_456' }));

    const res = await client.publishFeed('123', 'PAGE_TOKEN', 'Hello Facebook', 'https://example.com');

    expect(res.id).toBe('123_456');
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/v21.0/123/feed');
    expect(parsed.searchParams.get('access_token')).toBe('PAGE_TOKEN');
    expect(parsed.searchParams.get('appsecret_proof')).toBe(
      crypto.createHmac('sha256', appSecret).update('PAGE_TOKEN').digest('hex'),
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ message: 'Hello Facebook', link: 'https://example.com' });
  });

  it('attaches uploaded photos to a feed post', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: '1_2' }));
    await client.publishFeed('1', 'T', 'Album', undefined, undefined, ['p1', 'p2']);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).attached_media).toEqual([
      { media_fbid: 'p1' },
      { media_fbid: 'p2' },
    ]);
  });

  it('preserves real zero counts and engagement if Facebook denies access to views', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      reactions: { summary: { total_count: 14 } }, like_reactions: { summary: { total_count: 9 } },
      comments: { summary: { total_count: 0 } },
    })).mockResolvedValueOnce(jsonResponse({ error: { code: 200, message: 'Permission denied' } }, false, 403));
    const result = await client.getPostEngagement('1_2', 'TOKEN', false);
    expect(result.metrics).toEqual({ reactions: 14, likes: 9, comments: 0, views: null, shares: null });
    expect(result.note).toMatch(/permissions/);
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('metric')).toBe('post_media_view');
  });

  it('returns video views even when engagement is unavailable', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(jsonResponse({
      data: [{ name: 'total_video_views', values: [{ value: 32 }] }],
    }));
    const result = await client.getPostEngagement('123', 'TOKEN', true);
    expect(result.metrics).toMatchObject({ views: 32, likes: null });
    expect(new URL(fetchMock.mock.calls[1][0]).pathname).toBe('/v21.0/123/video_insights');
  });

  it('converts Graph API errors into FacebookGraphError with code and subcode', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: 'Session has expired', code: 190, error_subcode: 463, fbtrace_id: 'abc' } }, false, 400),
    );

    await expect(client.publishPhoto('1', 'T', 'https://img/x.jpg')).rejects.toMatchObject({
      code: 190,
      subcode: 463,
      requiresReauth: true,
    });
  });

  it('wraps network failures in a FacebookGraphError', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(client.deletePost('1_2', 'T')).rejects.toBeInstanceOf(FacebookGraphError);
  });

  it('sends Messenger replies as RESPONSE messages to the PSID', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ recipient_id: 'PSID', message_id: 'm_1' }));

    const res = await client.sendMessengerText('PAGE', 'T', 'PSID', 'Hi there');

    expect(res.message_id).toBe('m_1');
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/v21.0/PAGE/messages');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      recipient: { id: 'PSID' },
      messaging_type: 'RESPONSE',
      message: { text: 'Hi there' },
    });
  });

  it('sends a file by URL and sender actions as separate Messenger calls', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ recipient_id: 'PSID', message_id: 'm_2' }));
    await client.sendMessengerAttachment('PAGE', 'T', 'PSID', { type: 'image', url: 'https://cdn/x.png' });
    await client.sendMessengerAction('PAGE', 'T', 'PSID', 'typing_on');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      recipient: { id: 'PSID' }, messaging_type: 'RESPONSE',
      message: { attachment: { type: 'image', payload: { url: 'https://cdn/x.png', is_reusable: false } } },
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ recipient: { id: 'PSID' }, sender_action: 'typing_on' });
  });

  it('loads older messages with a cursor on the same conversation when importing history', async () => {
    const thread = { id: 'thread1', updated_time: '', messages: {
      data: [{ id: 'newer', created_time: '' }],
      paging: { next: 'opaque-url', cursors: { after: 'older' } },
    } };
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: 'oldest' }] }));
    const ids: string[] = [];
    for await (const batch of client.conversationMessagePages(thread, 'TOKEN', true)) {
      ids.push(...batch.map((m) => m.id));
    }
    expect(ids).toEqual(['newer', 'oldest']);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/v21.0/thread1/messages');
    expect(url.searchParams.get('after')).toBe('older');
  });

  it('subscribes the Page to messaging + feed webhook fields', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));

    await expect(client.subscribePageToWebhooks('PAGE', 'T')).resolves.toBe(true);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/v21.0/PAGE/subscribed_apps');
    expect(url.searchParams.get('subscribed_fields')).toBe('messages,messaging_postbacks,message_echoes,message_deliveries,message_reads,feed');
  });

  it('returns null instead of throwing when a Messenger profile is not accessible', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { code: 200, message: 'no permission' } }, false, 400));
    await expect(client.getMessengerUserProfile('PSID', 'T')).resolves.toBeNull();
  });

  it('builds an absolute permalink and swallows permalink failures', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ permalink_url: '/123/posts/456' }));
    await expect(client.getPermalink('123_456', 'T')).resolves.toBe('https://www.facebook.com/123/posts/456');

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 100 } }, false, 400));
    await expect(client.getPermalink('123_456', 'T')).resolves.toBeUndefined();
  });
});
