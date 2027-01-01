import request from 'supertest';
import { Types } from 'mongoose';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(60000);
describe('account-scoped calendar HTTP and MongoDB', () => {
  let f: NotificationFixture;
  let second: Types.ObjectId;
  const start = '2026-11-01T00:00:00.000Z';
  const end = '2026-12-01T00:00:00.000Z';
  beforeAll(async () => { f = await createNotificationFixture(); });
  beforeEach(async () => {
    await f.reset();
    await f.models.Post.deleteMany({});
    second = new Types.ObjectId();
    await f.models.SocialAccount.create({ _id: second, workspaceId: f.workspaceId, userId: f.ownerId,
      platform: 'instagram', platformAccountId: '456', accountName: 'Instagram', accessTokenEncrypted: 'test' });
  });
  afterAll(async () => { await f?.close(); });
  const get = (extra = {}, token?: string) => request(f.app.getHttpServer()).get('/api/v1/posts/calendar')
    .auth(token ?? f.token, { type: 'bearer' }).query({ workspaceId: f.workspaceId.toString(), start, end, ...extra });
  const seed = (targets: any[], extra = {}) => f.models.Post.collection.insertOne({
    workspaceId: f.workspaceId, userId: f.ownerId, baseContent: 'Campaign', isDeleted: false,
    status: 'partially_published', createdAt: new Date('2026-10-01'), scheduledAt: new Date('2026-11-05'),
    publishedAt: new Date('2026-11-20'), targets, ...extra,
  });

  it('shows a post created through HTTP on its future schedule date', async () => {
    const scheduledAt = new Date(Date.now() + 7 * 86400000);
    const created = await request(f.app.getHttpServer()).post('/api/v1/posts')
      .auth(f.token, { type: 'bearer' }).send({
        workspaceId: f.workspaceId.toString(), baseContent: 'Next week campaign',
        status: 'scheduled', scheduledAt: scheduledAt.toISOString(),
        targets: [{ accountId: f.accountId.toString(), platform: 'facebook' }],
      }).expect(201);
    const result = await get({
      start: new Date(scheduledAt.getTime() - 86400000).toISOString(),
      end: new Date(scheduledAt.getTime() + 86400000).toISOString(),
      accountId: f.accountId.toString(),
    }).expect(200);
    expect(result.body.data.entries).toEqual([expect.objectContaining({
      _id: created.body.data._id, status: 'scheduled', calendarAt: scheduledAt.toISOString(),
      preview: 'Next week campaign',
    })]);
  });

  it('uses selected target status, date and platform, preserving the unfiltered post view', async () => {
    await seed([
      { accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date('2026-11-10'), platformContent: 'Facebook caption' },
      { accountId: second, platform: 'instagram', status: 'failed' },
    ]);
    const fb = await get({ accountId: f.accountId.toString() }).expect(200);
    expect(fb.body.data.entries).toHaveLength(1);
    expect(fb.body.data.entries[0]).toMatchObject({ preview: 'Facebook caption', status: 'published', calendarAt: '2026-11-10T00:00:00.000Z', platforms: ['facebook'], accountIds: [f.accountId.toString()] });
    const ig = await get({ platform: 'instagram' }).expect(200);
    expect(ig.body.data.entries[0]).toMatchObject({ preview: 'Campaign', status: 'failed', calendarAt: '2026-11-05T00:00:00.000Z', platforms: ['instagram'] });
    const all = await get().expect(200);
    expect(all.body.data.entries[0]).toMatchObject({ preview: 'Campaign', status: 'partially_published', calendarAt: '2026-11-20T00:00:00.000Z' });
    expect((await get({ accountId: f.accountId.toString(), platform: 'instagram' }).expect(200)).body.data.entries).toEqual([]);
  });

  it('finds target-only dates with half-open boundaries and never borrows sibling publication dates', async () => {
    for (const publishedAt of [start, end, '2026-10-31T23:59:59.999Z']) {
      await seed([{ accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date(publishedAt) }],
        { scheduledAt: null, publishedAt: null });
    }
    await seed([{ accountId: f.accountId, platform: 'facebook', status: 'published' }], { scheduledAt: null });
    const result = await get({ accountId: f.accountId.toString() }).expect(200);
    expect(result.body.data.entries).toHaveLength(1);
    expect(result.body.data.entries[0].calendarAt).toBe(start);
  });

  it.each([
    ['pending', 'draft', 'draft', '2026-11-02'],
    ['pending', 'scheduled', 'scheduled', '2026-11-05'],
    ['processing', 'partially_published', 'publishing', '2026-11-05'],
    ['awaiting_share', 'partially_published', 'awaiting_share', '2026-11-05'],
    ['cancelled', 'failed', 'archived', '2026-11-05'],
  ])('maps %s targets in %s posts to %s', async (targetStatus, status, expected, date) => {
    await seed([{ accountId: f.accountId, platform: 'facebook', status: targetStatus }], { status, createdAt: new Date('2026-11-02') });
    const result = await get({ accountId: f.accountId.toString() }).expect(200);
    expect(result.body.data.entries[0]).toMatchObject({ status: expected, calendarAt: `${date}T00:00:00.000Z` });
  });

  it('deduplicates platform targets and uses their latest publication date', async () => {
    await f.models.SocialAccount.updateOne({ _id: second }, { platform: 'facebook' });
    await seed([
      { accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date('2026-11-03') },
      { accountId: second, platform: 'facebook', status: 'published', publishedAt: new Date('2026-11-04') },
    ]);
    const result = await get({ platform: 'facebook' }).expect(200);
    expect(result.body.data.entries).toHaveLength(1);
    expect(result.body.data.entries[0]).toMatchObject({ status: 'published', calendarAt: '2026-11-04T00:00:00.000Z', platforms: ['facebook'] });
    await f.models.SocialAccount.updateOne({ _id: second }, { isDeleted: true });
    const disconnected = await get({ platform: 'facebook' }).expect(200);
    expect(disconnected.body.data.entries[0]).toMatchObject({ calendarAt: '2026-11-03T00:00:00.000Z', accountIds: [f.accountId.toString()] });
  });

  it('validates filters and denies unauthorized, foreign and deleted accounts', async () => {
    await get({}, f.otherToken).expect(403);
    for (const extra of [{ accountId: 'invalid' }, { after: 'invalid' }, { platform: 'invalid' }, { end: start }]) await get(extra).expect(400);
    await get({ accountId: new Types.ObjectId().toString() }).expect(404);
    await f.models.SocialAccount.updateOne({ _id: second }, { workspaceId: new Types.ObjectId() });
    await get({ accountId: second.toString() }).expect(404);
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { isDeleted: true });
    await get({ accountId: f.accountId.toString() }).expect(404);
  });

  it('paginates scoped entries and excludes foreign and deleted posts', async () => {
    const targets = [{ accountId: f.accountId, platform: 'facebook', status: 'published', publishedAt: new Date(start) }];
    await Promise.all(Array.from({ length: 103 }, () => seed(targets)));
    await seed(targets, { isDeleted: true });
    await seed(targets, { workspaceId: new Types.ObjectId() });
    const first = (await get({ accountId: f.accountId.toString() }).expect(200)).body.data;
    expect(first.entries).toHaveLength(100);
    const next = (await get({ accountId: f.accountId.toString(), after: first.nextCursor }).expect(200)).body.data;
    expect(next.entries).toHaveLength(3);
    expect(next.nextCursor).toBeNull();
    expect(new Set([...first.entries, ...next.entries].map((p) => p._id)).size).toBe(103);
  });
});
