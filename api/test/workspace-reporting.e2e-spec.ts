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

  it('aggregates a platform category across multiple accounts without leaking other targets or alerts', async () => {
    const second = new Types.ObjectId(), instagram = new Types.ObjectId();
    for (const [id, platform] of [[second, 'facebook'], [instagram, 'instagram']] as const) await f.models.SocialAccount.create({ _id: id, workspaceId: f.workspaceId, userId: f.ownerId, platform, platformAccountId: id.toString(), accountName: 'Same name', accessTokenEncrypted: 'test' });
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Shared', status: 'partially_published', targets: [
      { accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date() },
      { accountId: second, platform: 'facebook', status: 'published', publishedAt: new Date() },
      { accountId: instagram, platform: 'instagram', status: 'failed' },
    ] });
    for (const [id, title] of [[second, 'Page alert'], [instagram, 'Instagram alert']] as const) await f.service.sendNotification({ userId: f.ownerId.toString(), workspaceId: f.workspaceId.toString(), message: 'Alert', title, accountIds: [id.toString()] });
    const report = await service.report({ workspaceId: f.workspaceId.toString(), platform: 'facebook' }, f.ownerId.toString());
    expect(report.timeline.reduce((total, day) => total + day.published, 0)).toBe(2);
    expect(report.recent[0].targets).toHaveLength(2);
    expect(report.recent[0].status).toBe('published');
    expect(report.activity.map((a) => a.title)).toEqual(['Page alert']);
    await expect(service.report({ workspaceId: f.workspaceId.toString(), platform: 'facebook', accountId: instagram.toString() }, f.ownerId.toString())).rejects.toThrow('Connected account not found');
  });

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

  it('scopes list content, platforms, status and publication date and filters upcoming before limiting', async () => {
    await f.models.Post.deleteMany({});
    const secondId = new Types.ObjectId();
    await f.models.SocialAccount.create({ _id: secondId, workspaceId: f.workspaceId, userId: f.ownerId, platform: 'instagram', platformAccountId: '456', accountName: 'Instagram', accessTokenEncrypted: 'test' });
    const publishedAt = new Date('2026-01-02T12:00:00Z');
    const shared = await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Shared', status: 'partially_published', publishedAt: new Date(), targets: [
      { accountId: f.accountId, platform: 'facebook', platformContent: 'Facebook copy', status: 'published', publishedAt },
      { accountId: secondId, platform: 'instagram', status: 'failed' },
    ] });
    const query = { workspaceId: f.workspaceId.toString(), accountId: f.accountId.toString() };
    const first = (await service.report(query, f.ownerId.toString())).recent[0];
    expect(first).toMatchObject({ baseContent: 'Facebook copy', status: 'published', publishedAt });
    expect(first.targets).toHaveLength(1);
    expect(first.targets[0].platform).toBe('facebook');
    const other = (await service.report({ ...query, accountId: secondId.toString() }, f.ownerId.toString())).recent[0];
    expect(other).toMatchObject({ status: 'failed', publishedAt: null, baseContent: 'Shared' });
    expect(other.targets).toHaveLength(1);
    const all = (await service.report({ workspaceId: query.workspaceId }, f.ownerId.toString())).recent[0];
    expect(all.status).toBe('partially_published');
    expect(all.targets).toHaveLength(2);
    await f.models.Post.updateOne({ _id: shared._id }, { isDeleted: true });
    for (let i = 0; i < 6; i++) await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Other pending', status: 'scheduled', scheduledAt: new Date(Date.now() + i * 1000), targets: [
      { accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt },
      { accountId: secondId, platform: 'instagram', status: 'pending' },
    ] });
    await f.models.Post.create({ workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Upcoming', status: 'scheduled', scheduledAt: new Date(Date.now() + 60000), targets: [
      { accountId: f.accountId, platform: 'facebook', platformContent: 'Scheduled copy', status: 'pending' },
    ] });
    const upcoming = (await service.report(query, f.ownerId.toString())).upcoming;
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0]).toMatchObject({ baseContent: 'Scheduled copy', status: 'scheduled', publishedAt: null });
  });

  it('uses stable alert identities for duplicate names and keeps general and legacy alerts in the workspace view', async () => {
    const secondId = new Types.ObjectId();
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { accountName: 'Same name' });
    await f.models.SocialAccount.create({ _id: secondId, workspaceId: f.workspaceId, userId: f.ownerId, platform: 'facebook', platformAccountId: '456', accountName: 'Same name', accessTokenEncrypted: 'test' });
    const notifications = f.service;
    const base = { userId: f.ownerId.toString(), workspaceId: f.workspaceId.toString(), message: 'Alert', accountName: 'Same name', platforms: ['facebook'] };
    await notifications.sendNotification({ ...base, title: 'First', accountIds: [f.accountId.toString()], eventKey: 'first' });
    await notifications.sendNotification({ ...base, title: 'Second', accountIds: [secondId.toString()], eventKey: 'second' });
    await notifications.sendNotification({ ...base, title: 'Legacy' });
    await notifications.sendNotification({ ...base, title: 'General', platforms: [] });
    await notifications.sendNotification({ ...base, title: 'Foreign workspace', workspaceId: new Types.ObjectId().toString(), accountIds: [f.accountId.toString()] });
    await notifications.sendNotification({ ...base, title: 'Other recipient', userId: f.otherId.toString(), accountIds: [f.accountId.toString()] });
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { accountName: 'Renamed' });
    const query = { workspaceId: f.workspaceId.toString() };
    const selected = await service.report({ ...query, accountId: f.accountId.toString() }, f.ownerId.toString());
    expect(selected.activity.map((a) => a.title)).toEqual(['First']);
    expect(selected.unreadNotifications).toBe(1);
    const all = await service.report(query, f.ownerId.toString());
    expect(all.activity.map((a) => a.title).sort()).toEqual(['First', 'General', 'Legacy', 'Second']);
    expect(all.unreadNotifications).toBe(4);
    await f.models.SocialAccount.updateMany({}, { isDeleted: true });
    expect((await service.report(query, f.ownerId.toString())).unreadNotifications).toBe(4);
  });
});
