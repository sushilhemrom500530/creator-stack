import { readInsight, scopeReportPost, WorkspaceReportingService } from './workspace-reporting.service';
import { PostTarget } from '../posts/schemas/post.schema';
import { Types } from 'mongoose';

jest.mock('../../common/utils', () => ({ ...jest.requireActual('../../common/utils'), decryptToken: () => 'test-token' }));

describe('workspace reporting', () => {
  function metricFixture(platform: string, rows: unknown[] = []) {
    const account = { _id: new Types.ObjectId(), platform, platformAccountId: 'platform-account', accessTokenEncrypted: 'encrypted', metadata: {}, status: 'active', followersCount: 999 };
    const provider = { getAnalytics: jest.fn().mockResolvedValue({ rawMetrics: { insights: rows } }) };
    const instagram = { getAccountDetails: jest.fn().mockResolvedValue({ followers_count: 0 }) };
    const threads = { getFollowerCount: jest.fn().mockResolvedValue(32) };
    const facebook = { getPageDetails: jest.fn().mockResolvedValue({ followers_count: 27, fan_count: 15 }) };
    const service = new WorkspaceReportingService({ findOne: async () => ({}) } as never, { findOne: () => ({ lean: async () => account }) } as never, {} as never, {} as never, {} as never,
      { hasProvider: () => true, getProvider: () => provider } as never, facebook as never, instagram as never, threads as never);
    const query = { workspaceId: new Types.ObjectId().toString(), accountId: account._id.toString(), timeframe: '7d' };
    return { service, query, user: new Types.ObjectId().toString(), account, provider, instagram, threads, facebook };
  }

  it('refreshes Instagram followers for the exact account and retains a real zero', async () => {
    const f = metricFixture('instagram', [{ name: 'likes', total_value: { value: 0 } }]);
    const data = await f.service.accountMetrics(f.query, f.user) as any;
    expect(f.instagram.getAccountDetails).toHaveBeenCalledWith('platform-account', 'test-token');
    expect(f.facebook.getPageDetails).not.toHaveBeenCalled();
    expect(data).toMatchObject({ followers: 0, likes: 0, comments: null, availability: 'partial' });
    expect(data.supportedMetrics).toContain('reach');
    expect(data.supportedMetrics).not.toContain('pageLikes');
    const range = f.provider.getAnalytics.mock.calls[0][1];
    expect(range.startDate.getUTCHours()).toBe(0);
  });

  it('keeps successful insights when the profile request fails without using an unverified saved count', async () => {
    const f = metricFixture('instagram', [{ name: 'views', total_value: { value: 54 } }]);
    f.instagram.getAccountDetails.mockRejectedValue(new Error('No profile permission'));
    expect(await f.service.accountMetrics(f.query, f.user)).toMatchObject({ followers: null, views: 54, availability: 'partial' });
  });

  it('retrieves Threads followers separately and combines reposts and quotes', async () => {
    const f = metricFixture('threads', ['likes', 'replies', 'reposts', 'quotes'].map((name) => ({ name, values: [{ value: 2 }] })));
    expect(await f.service.accountMetrics(f.query, f.user)).toMatchObject({ followers: 32, likes: 2, comments: 2, shares: 4, engagements: 8 });
    expect(f.threads.getFollowerCount).toHaveBeenCalledWith('platform-account', 'test-token');
  });

  it('does not mark an empty provider response as freshly collected data', async () => {
    const f = metricFixture('instagram');
    f.instagram.getAccountDetails.mockRejectedValue(new Error('Unavailable'));
    expect(await f.service.accountMetrics(f.query, f.user)).toMatchObject({ followers: null, views: null, availability: 'unavailable', fetchedAt: null });
  });

  it('isolates cached metrics by account and stops live requests for revoked connections', async () => {
    const f = metricFixture('facebook');
    await f.service.accountMetrics(f.query, f.user);
    await f.service.accountMetrics(f.query, f.user);
    expect(f.provider.getAnalytics).toHaveBeenCalledTimes(1);
    f.account._id = new Types.ObjectId();
    await f.service.accountMetrics({ ...f.query, accountId: f.account._id.toString() }, f.user);
    expect(f.provider.getAnalytics).toHaveBeenCalledTimes(2);
    f.account.status = 'revoked';
    expect(await f.service.accountMetrics(f.query, f.user)).toMatchObject({ followers: null, availability: 'reconnect' });
    expect(f.provider.getAnalytics).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['published', 'published'], ['failed', 'failed'], ['processing', 'publishing'],
    ['awaiting_share', 'awaiting_share'], ['cancelled', 'archived'], ['pending', 'publishing'],
  ])('derives %s target status without inheriting another account outcome', (targetStatus, expected) => {
    const accountId = new Types.ObjectId();
    const post = { baseContent: 'Shared', status: 'partially_published', publishedAt: new Date(),
      targets: [{ accountId, platform: 'facebook', status: targetStatus, platformContent: 'Scoped' },
        { accountId: new Types.ObjectId(), platform: 'instagram', status: 'published', publishedAt: new Date() }] as PostTarget[] };
    const scoped = scopeReportPost(post, accountId.toString());
    expect(scoped).toMatchObject({ baseContent: 'Scoped', status: expected, publishedAt: null });
    expect(scoped.targets).toHaveLength(1);
    expect(scopeReportPost(post)).toBe(post);
    expect(post.targets).toHaveLength(2);
    post.targets[0].platformContent = '';
    expect(scopeReportPost(post, accountId.toString()).baseContent).toBe('Shared');
  });

  it('distinguishes unavailable metrics from a genuine zero', () => {
    expect(readInsight([], ['likes'])).toBeNull();
    expect(readInsight([{ name: 'likes', values: [] }], ['likes'])).toBeNull();
    expect(readInsight([{ name: 'likes', total_value: { value: 0 } }], ['likes'])).toBe(0);
    expect(readInsight([{ name: 'likes', values: [{ value: 2 }, { value: 5 }] }], ['likes'])).toBe(7);
    expect(readInsight([{ name: 'likes', values: [{ value: { organic: 3 } }] }], ['likes'])).toBeNull();
  });

  it('denies access before reading account or post data', async () => {
    const workspaces = { findOne: jest.fn().mockResolvedValue(null) };
    const accounts = { find: jest.fn(), findOne: jest.fn() };
    const service = new WorkspaceReportingService(workspaces as never, accounts as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const query = { workspaceId: new Types.ObjectId().toString(), accountId: new Types.ObjectId().toString() };
    const user = new Types.ObjectId().toString();
    await expect(service.report(query, user)).rejects.toThrow('Workspace access denied');
    await expect(service.accountMetrics(query, user)).rejects.toThrow('Workspace access denied');
    expect(accounts.find).not.toHaveBeenCalled();
    expect(accounts.findOne).not.toHaveBeenCalled();
  });

  it('never requests Page insights for a personal profile', async () => {
    const workspaces = { findOne: jest.fn().mockResolvedValue({}) };
    const accounts = { findOne: jest.fn().mockReturnValue({ lean: async () => ({ metadata: { connectionType: 'profile' } }) }) };
    const providers = { getProvider: jest.fn() };
    const service = new WorkspaceReportingService(workspaces as never, accounts as never, {} as never, {} as never, {} as never, providers as never, {} as never);
    const data = await service.accountMetrics({ workspaceId: new Types.ObjectId().toString(), accountId: new Types.ObjectId().toString() }, new Types.ObjectId().toString());
    expect(data).toMatchObject({ followers: null, likes: null, fetchedAt: null });
    expect(providers.getProvider).not.toHaveBeenCalled();
  });
});
