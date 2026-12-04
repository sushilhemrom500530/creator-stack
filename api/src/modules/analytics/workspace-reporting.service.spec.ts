import { readInsight, scopeReportPost, WorkspaceReportingService } from './workspace-reporting.service';
import { PostTarget } from '../posts/schemas/post.schema';
import { Types } from 'mongoose';

describe('workspace reporting', () => {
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
