import request from 'supertest';
import { Types } from 'mongoose';
import { createNotificationFixture, NotificationFixture } from './notifications.fixture';

jest.setTimeout(60000);

describe('Notifications: real HTTP and MongoDB', () => {
  let f: NotificationFixture;
  const url = '/api/v1/notifications';
  const webhook = '/api/v1/social-accounts/webhooks/facebook';
  const http = () => request(f.app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${f.token}` });
  const sendWebhook = (payload: object) => {
    const body = JSON.stringify(payload);
    return http().post(webhook).set('Content-Type', 'application/json').set('x-hub-signature-256', f.sign(body)).send(body);
  };
  const feed = (item = 'comment', id = 'c1', extra: object = {}) => ({ object: 'page', entry: [{ id: '123', time: 1700000000, changes: [{ field: 'feed', value: { item, verb: 'add', post_id: '123_456', from: { id: 'visitor', name: 'Alex' }, ...(item === 'comment' ? { comment_id: id } : { share_id: id }), ...extra } }] }] });
  const messenger = (mid = 'm1', extra: object = {}) => ({ object: 'page', entry: [{ id: '123', time: 1700000000, messaging: [{ sender: { id: 'visitor' }, recipient: { id: '123' }, timestamp: 1700000000000, message: { mid, text: 'A real persisted test message' }, ...extra }] }] });

  beforeAll(async () => { f = await createNotificationFixture(); await f.app.listen(0, '127.0.0.1'); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { if (f) await f.close(); });

  async function openStream(token: string) {
    const controller = new AbortController();
    const response = await fetch(`${await f.app.getUrl()}${url}/events`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('cache-control')).toContain('no-transform');
    const events: Array<{ type: string }> = [];
    let ended = false;
    const task = (async () => {
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let boundary: number;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            if (frame.startsWith('data: ')) events.push(JSON.parse(frame.slice(6)));
          }
        }
      } catch (error) { if (!controller.signal.aborted) throw error; }
      finally { ended = true; reader.releaseLock(); }
    })();
    return { events, ended: () => ended, close: async () => { controller.abort(); await task; } };
  }

  async function eventually(predicate: () => boolean, timeout = 10000) {
    const end = Date.now() + timeout;
    while (!predicate() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
    expect(predicate()).toBe(true);
  }

  it('pushes database changes only to their recipient, including read and dismiss operations', async () => {
    await http().get(`${url}/events`).expect(401);
    await http().get(`${url}/events`).set('Authorization', `Bearer ${f.expiredToken}`).expect(401);
    const owner = await openStream(f.token);
    const other = await openStream(f.otherToken);
    try {
      await eventually(() => owner.events.some(e => e.type === 'ready') && other.events.some(e => e.type === 'ready'));
      // Native collection writes bypass NotificationsService, as a separate worker would.
      const row = await f.models.Notification.collection.insertOne({ userId: f.ownerId, title: 'Worker event', message: 'Private details', read: false, dismissed: false, createdAt: new Date() });
      await eventually(() => owner.events.some(e => e.type === 'change'));
      expect(other.events).toEqual([{ type: 'ready' }]);
      let changes = owner.events.length;
      await http().patch(`${url}/${row.insertedId}/read`).set(auth()).expect(200);
      await eventually(() => owner.events.length > changes);
      changes = owner.events.length;
      await http().delete(`${url}/${row.insertedId}`).set(auth()).expect(200);
      await eventually(() => owner.events.length > changes);
      expect(owner.events.every(e => Object.keys(e).join() === 'type')).toBe(true);
      expect(other.events).toEqual([{ type: 'ready' }]);
    } finally { await Promise.all([owner.close(), other.close()]); }
  });

  it('ends a stream at JWT expiry and restores the database snapshot on a new connection', async () => {
    const stream = await openStream(f.shortLivedToken(3));
    try {
      await eventually(() => stream.ended());
      expect(stream.events).toContainEqual({ type: 'reconnect' });
    } finally { await stream.close(); }
    await f.service.sendNotification({ userId: f.ownerId.toString(), title: 'While disconnected', message: 'Recovered' });
    const resumed = await openStream(f.token);
    try {
      await eventually(() => resumed.events.some(e => e.type === 'ready'));
      const response = await http().get(url).set(auth()).expect(200);
      expect(response.body.data[0].title).toBe('While disconnected');
    } finally { await resumed.close(); }
  });

  it('enforces real JWT authentication and rejects expired or malformed tokens', async () => {
    await http().get(url).expect(401);
    await http().get(url).set('Authorization', 'Bearer invalid').expect(401);
    await http().get(url).set('Authorization', `Bearer ${f.expiredToken}`).expect(401);
    const res = await http().get(url).set(auth()).expect(200);
    expect(res.body).toMatchObject({ success: true, data: [], meta: { unreadCount: 0, total: 0 } });
  });

  it('verifies subscriptions and signatures before any database writes', async () => {
    await http().get(webhook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'test-verify-token', 'hub.challenge': '12345' }).expect(200, '12345');
    await http().get(webhook).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '12345' }).expect(403);
    await http().post(webhook).send(feed()).expect(401);
    await http().post(webhook).set('x-hub-signature-256', f.sign('{}')).send(feed()).expect(401);
    expect(await f.models.Notification.countDocuments()).toBe(0);
  });

  it('stores separate exact comment, reaction and share events with correct post links', async () => {
    const comment = 'Full comment text '.repeat(60);
    await sendWebhook(feed('comment', 'c1', { message: comment })).expect(200);
    await sendWebhook(feed('reaction', '', { reaction_type: 'LOVE' })).expect(200);
    await sendWebhook(feed('share', 's1')).expect(200);
    const response = await http().get(url).set(auth()).query({ platform: 'facebook', category: 'engagement' }).expect(200);
    expect(response.body.meta).toMatchObject({ unreadCount: 3, total: 3 });
    expect(response.body.data.map((n: any) => n.eventType).sort()).toEqual(['comment', 'reaction', 'share']);
    const stored = response.body.data.find((n: any) => n.eventType === 'comment');
    expect(stored.message).toBe(comment.trim());
    expect(stored.accountName).toBe('Test Page');
    expect(stored.link).toMatch(/^\/user\/inbox\?view=comments&post=[a-f0-9]{24}&account=[a-f0-9]{24}$/);
    expect(new Date(stored.createdAt).getTime()).not.toBeNaN();
  });

  it('deduplicates concurrent deliveries and does not resurrect read or dismissed events', async () => {
    await Promise.all(Array.from({ length: 8 }, () => sendWebhook(feed()).expect(200)));
    expect(await f.models.Notification.countDocuments()).toBe(1);
    const doc = await f.models.Notification.findOne();
    await http().patch(`${url}/${doc!._id}/read`).set(auth()).expect(200);
    await sendWebhook(feed()).expect(200);
    expect((await http().get(`${url}/unread-count`).set(auth())).body.data.unreadCount).toBe(0);
    await http().delete(`${url}/${doc!._id}`).set(auth()).expect(200);
    await sendWebhook(feed()).expect(200);
    expect((await http().get(url).set(auth())).body.meta.total).toBe(0);
    expect(await f.models.Notification.countDocuments()).toBe(1);
  });

  it('keeps recipient isolation on list, read, dismiss and mark-all actions', async () => {
    await sendWebhook(feed()).expect(200);
    const doc = await f.models.Notification.findOne();
    const other = { Authorization: `Bearer ${f.otherToken}` };
    expect((await http().get(url).set(other).expect(200)).body.meta.total).toBe(0);
    await http().patch(`${url}/${doc!._id}/read`).set(other).expect(404);
    await http().delete(`${url}/${doc!._id}`).set(other).expect(404);
    await http().patch(`${url}/mark-all-read`).set(other).expect(200);
    expect((await f.models.Notification.findById(doc!._id))!.read).toBe(false);
    await http().patch(`${url}/bad-id/read`).set(auth()).expect(400);
    await http().delete(`${url}/bad-id`).set(auth()).expect(400);
  });

  it('validates filters and handles all supported platforms and activity categories', async () => {
    for (const platform of ['facebook', 'instagram', 'x', 'linkedin', 'threads', 'youtube', 'pinterest', 'tiktok']) {
      await f.service.sendNotification({ userId: f.ownerId.toString(), title: `${platform} test`, message: 'Test fixture', platforms: [platform], category: 'publishing' });
      const res = await http().get(url).set(auth()).query({ platform, category: 'publishing' }).expect(200);
      expect(res.body.meta.total).toBe(1);
      expect(res.body.data[0].platforms).toEqual([platform]);
    }
    await http().get(url).set(auth()).query({ platform: 'unsupported' }).expect(400);
    await http().get(url).set(auth()).query({ category: 'unsupported' }).expect(400);
    await http().get(url).set(auth()).query({ page: 'not-a-page' }).expect(400);
    await http().get(url).set(auth()).query({ unreadOnly: 'not-a-boolean' }).expect(400);
  });

  it('paginates deterministically and distinguishes unreadOnly=false from true', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    await f.models.Notification.insertMany(Array.from({ length: 25 }, (_, i) => ({ userId: f.ownerId, title: `Event ${i}`, message: 'Test fixture', createdAt, read: i < 5 })));
    const first = await http().get(url).set(auth()).query({ page: 1, limit: 20, unreadOnly: false }).expect(200);
    const second = await http().get(url).set(auth()).query({ page: 2, limit: 20, unreadOnly: false }).expect(200);
    expect(new Set([...first.body.data, ...second.body.data].map(n => n._id)).size).toBe(25);
    const unread = await http().get(url).set(auth()).query({ unreadOnly: true }).expect(200);
    expect(unread.body.meta.total).toBe(20);
    expect(first.body.meta.total).toBe(25);
  });

  it('stores Messenger events and marks related notifications read with the conversation', async () => {
    await sendWebhook(messenger()).expect(200);
    await sendWebhook(messenger()).expect(200);
    expect(await f.models.Message.countDocuments()).toBe(1);
    const conversation = await f.models.Conversation.findOne();
    expect(conversation!.unreadCount).toBe(1);
    const notifications = await http().get(url).set(auth()).query({ category: 'inbox' }).expect(200);
    expect(notifications.body.meta.total).toBe(1);
    expect(notifications.body.data[0].link).toBe(`/user/inbox?conversation=${conversation!._id}`);
    await http().patch(`/api/v1/inbox/conversations/${conversation!._id}/read`).set(auth()).expect(200);
    expect((await http().get(`${url}/unread-count`).set(auth())).body.data.unreadCount).toBe(0);
  });

  it('delivers the same Page message to each connected workspace', async () => {
    const secondWorkspace = new Types.ObjectId();
    await f.models.SocialAccount.create({ userId: f.otherId, workspaceId: secondWorkspace, platform: 'facebook', platformAccountId: '123', accountName: 'Second workspace Page', accessTokenEncrypted: 'unused' });
    await sendWebhook(messenger()).expect(200);
    expect(await f.models.Notification.countDocuments({ eventType: 'message' })).toBe(2);
    expect(await f.models.Message.countDocuments()).toBe(2);
  });

  it('safely migrates the legacy global message index and is repeatable', async () => {
    const { migrateNotificationIndexes } = require('../scripts/notification-indexes.cjs');
    await f.models.Message.collection.createIndex({ platformMessageId: 1 }, { unique: true, partialFilterExpression: { platformMessageId: { $type: 'string' } } });
    expect((await migrateNotificationIndexes(f.connection.db)).legacyGlobalMessageIndex).toBe(true);
    expect((await migrateNotificationIndexes(f.connection.db, true)).legacyGlobalMessageIndex).toBe(false);
    expect((await migrateNotificationIndexes(f.connection.db, true)).accountScopedMessageIndex).toBe(true);
    const indexList = await f.models.Message.collection.indexes();
    expect(indexList.some(index => index.name === 'platformMessageId_1')).toBe(false);
  });

  it('deduplicates Messenger postbacks even when Meta omits mid', async () => {
    const payload = messenger('unused', { message: undefined, postback: { title: 'Get started', payload: 'START' } });
    await sendWebhook(payload).expect(200);
    await sendWebhook(payload).expect(200);
    expect(await f.models.Notification.countDocuments()).toBe(1);
    expect(await f.models.Message.countDocuments()).toBe(1);
  });

  it('ignores own activity, removals, untracked posts and disconnected accounts', async () => {
    await sendWebhook(feed('comment', 'own', { from: { id: '123' } })).expect(200);
    await sendWebhook(feed('comment', 'removed', { verb: 'remove' })).expect(200);
    await sendWebhook(feed('comment', 'untracked', { post_id: '123_999' })).expect(200);
    await f.models.SocialAccount.updateOne({ _id: f.accountId }, { isDeleted: true });
    await sendWebhook(feed()).expect(200);
    expect(await f.models.Notification.countDocuments()).toBe(0);
  });

  it('creates publishing notifications from the real create-post HTTP flow', async () => {
    const post = await http().post('/api/v1/posts').set(auth()).send({ workspaceId: f.workspaceId.toString(), baseContent: 'Publish integration test', targets: [{ accountId: f.accountId.toString(), platform: 'facebook' }], publishNow: true }).expect(201);
    expect(post.body.data.status).toBe('published');
    const notifications = await http().get(url).set(auth()).query({ category: 'publishing', platform: 'facebook' }).expect(200);
    expect(notifications.body.meta.total).toBe(1);
    expect(notifications.body.data[0].link).toBe(`/user/posts/view/${post.body.data._id}`);
    expect(f.externalProvider.publishPost).toHaveBeenCalledTimes(1);
  });

  it('stores reconnection alerts and publishing failures without duplicate connection alerts', async () => {
    f.externalProvider.publishPost.mockResolvedValue({ success: false, errorMessage: 'Permission revoked', requiresReauth: true });
    await http().post('/api/v1/posts').set(auth()).send({ workspaceId: f.workspaceId.toString(), baseContent: 'Rejected publish', targets: [{ accountId: f.accountId.toString(), platform: 'facebook' }], publishNow: true }).expect(201);
    const security = await http().get(url).set(auth()).query({ category: 'security', platform: 'facebook' }).expect(200);
    expect(security.body.meta.total).toBe(1);
    expect(security.body.data[0].eventType).toBe('reconnect_required');
    const publishing = await http().get(url).set(auth()).query({ category: 'publishing' }).expect(200);
    expect(publishing.body.data[0].eventType).toBe('publish_failed');
  });
});
