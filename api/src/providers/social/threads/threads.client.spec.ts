import { ThreadsClient } from './threads.client';

describe('Threads account followers', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  it('reads the latest total rather than adding daily follower samples', async () => {
    const fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [{ name: 'followers_count', values: [{ value: 18 }, { value: 24 }] }] }) });
    global.fetch = fetch;
    expect(await new ThreadsClient().getFollowerCount('selected-account', 'token')).toBe(24);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1.0/selected-account/threads_insights');
    expect(url.searchParams.get('metric')).toBe('followers_count');
    expect(url.searchParams.has('since')).toBe(false);
  });

  it.each([
    [{ data: [{ name: 'followers_count', total_value: { value: 0 } }] }, 0],
    [{ data: [] }, null],
    [{ error: { message: 'Permission denied' } }, null],
  ])('preserves zero and unavailable responses', async (body, expected) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body });
    expect(await new ThreadsClient().getFollowerCount('selected-account', 'token')).toBe(expected);
  });
});
