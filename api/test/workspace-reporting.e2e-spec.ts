import { Types } from 'mongoose';
import { WorkspaceReportingService } from '../src/modules/analytics/workspace-reporting.service';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(60000);
describe('workspace reporting with MongoDB', () => {
  let f: NotificationFixture;
  let service: WorkspaceReportingService;
  beforeAll(async () => { f = await createNotificationFixture(); });
  beforeEach(async () => {
    await f.reset();
    service = new WorkspaceReportingService(f.models.Workspace as never, f.models.SocialAccount as never, f.models.Post as never, f.models.Conversation as never, f.models.Notification as never, {} as never, {} as never);
  });
  afterAll(async () => { await f?.close(); });

  it('counts target publications and unread messages only for the selected account and period', async () => {
    const secondId = new Types.ObjectId();
    await f.models.SocialAccount.create({ _id: secondId, workspaceId: f.workspaceId, userId: f.ownerId, platform: 'instagram', platformAccountId: '456', accountName: 'Instagram', accessTokenEncrypted: 'test' });
    const now = new Date();
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Shared campaign', status: 'partially_published', targets: [
      { accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: now },
      { accountId: secondId, platform: 'instagram', status: 'failed' },
    ] });
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Old publication', status: 'published', targets: [{ accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date(Date.now() - 100 * 86400000) }] });
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Deleted', status: 'published', isDeleted: true, targets: [{ accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: now }] });
    await f.models.Conversation.create({ workspaceId: f.workspaceId, socialAccountId: f.accountId, platform: 'facebook', participantId: 'visitor', unreadCount: 3 });
    const query = { workspaceId: f.workspaceId.toString(), timeframe: '7d', accountId: f.accountId.toString() };
    const report = await service.report(query, f.ownerId.toString());
    expect(report.accounts.find((a) => a.id === query.accountId)).toMatchObject({ published: 1, failed: 0, unreadMessages: 3 });
    expect(report.timeline).toHaveLength(7);
    expect(report.timeline.reduce((n, d) => n + d.published, 0)).toBe(1);
    const other = await service.report({ ...query, accountId: secondId.toString() }, f.ownerId.toString());
    expect(other.accounts.find((a) => a.id === secondId.toString())).toMatchObject({ published: 0, failed: 1, unreadMessages: 0 });
  });

  it('rejects foreign users and account IDs; an empty workspace reports no invented totals', async () => {
    const query = { workspaceId: f.workspaceId.toString() };
    await expect(service.report(query, f.otherId.toString())).rejects.toThrow('Workspace access denied');
    await expect(service.report({ ...query, accountId: new Types.ObjectId().toString() }, f.ownerId.toString())).rejects.toThrow('Connected account not found');
    await f.models.SocialAccount.updateMany({}, { isDeleted: true });
    const report = await service.report(query, f.ownerId.toString());
    expect(report.accounts).toEqual([]);
    expect(report.recent).toEqual([]);
    expect(report.timeline.every((d) => d.published === 0)).toBe(true);
  });
});
