import { createHmac } from 'crypto';
import { Types } from 'mongoose';
import { api, startApp, testAppSecret, testMongoUri } from './app.harness';
import { toCommentKey } from '../src/modules/comments/comment-key.util';

Object.assign(process.env, { WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-me', META_INBOX_PERMISSIONS: 'true', META_GRAPH_VERSION: 'v21.0' });

const GRAPH = 'https://graph.facebook.com/v21.0/';
const now = () => Math.floor(Date.now() / 1000);
const connectBody = { phoneNumberId: '111222333', businessAccountId: '999888777', accessToken: 'wa-token' };

(testMongoUri ? describe : describe.skip)('WhatsApp, Instagram messages and comments (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let owner: any, stranger: any, viewer: any, workspaceId: string, numberId: string;
  const original = globalThis.fetch;
  const calls: Array<{ method: string; path: string; body: any; auth: string | null }> = [];
  /** Answers that replace the normal one, by the start of the path. */
  let overrides: Record<string, { status?: number; json: unknown }> = {};
  const as = (user: any) => ctx.as(user.token);
  const model = (name: string) => ctx.model(name);

  const play = async (input: any, init: any = {}) => {
    const url = String(input);
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
    if (url === 'https://lookaside.fbsbx.com/file') return new Response('PHOTO', { status: new Headers(init.headers).get('authorization') === 'Bearer wa-token' ? 200 : 401 });
    if (url.startsWith('https://graph.threads.net/v1.0/')) {
      const path = url.slice('https://graph.threads.net/v1.0/'.length);
      calls.push({ method: init.method || 'GET', path, body: init.body ? Object.fromEntries(init.body.startsWith('{') ? Object.entries(JSON.parse(init.body)) : new URLSearchParams(init.body)) : undefined, auth: null });
      if (path.startsWith('T_POST/conversation')) return reply({ data: [
        { id: 'r2', text: 'Nested', username: 'sam', timestamp: '2026-12-02T00:00:00Z', replied_to: { id: 'r1' } },
        { id: 'r1', text: 'Top', username: 'kim', timestamp: '2026-12-01T00:00:00Z', replied_to: { id: 'T_POST' }, hide_status: 'HIDDEN' },
      ] });
      if (path.startsWith('container')) return reply({ status: 'FINISHED' });
      if (path.startsWith('threads1/threads_publish')) return reply({ id: 'new-thread' });
      if (path.startsWith('threads1/threads')) return reply({ id: 'container' });
      return reply({ success: true });
    }
    if (!url.startsWith(GRAPH)) return original(input, init);
    const path = url.slice(GRAPH.length);
    calls.push({ method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : undefined, auth: new Headers(init.headers).get('authorization') });
    const override = Object.keys(overrides).find((k) => path.startsWith(k));
    if (override) return reply(overrides[override].json, overrides[override].status);
    if (path.startsWith('999888777/phone_numbers')) return reply({ data: [{ id: '111222333', verified_name: 'Acme Shop', display_phone_number: '+1 555-010-0000' }] });
    if (path.startsWith('999888777/subscribed_apps')) return reply({ success: true });
    if (path.startsWith('999888777/message_templates')) return reply({ data: [
      { id: '1', name: 'order_ready', status: 'APPROVED', category: 'UTILITY', language: 'en_US', components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} is ready. Thanks {{1}}!' }, { type: 'FOOTER', text: 'Acme' }] },
      { id: '2', name: 'photo_promo', status: 'APPROVED', category: 'MARKETING', language: 'en_US', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Sale' }] },
      { id: '3', name: 'waiting', status: 'PENDING', category: 'MARKETING', language: 'en_US', components: [{ type: 'BODY', text: 'Soon' }] },
    ] });
    if (path.startsWith('111222333/messages')) return init.body.includes('"status":"read"') ? reply({ success: true }) : reply({ contacts: [{ input: 'x', wa_id: '15550109999' }], messages: [{ id: `wamid.out${calls.length}` }] });
    if (path.startsWith('media-1')) return reply({ url: 'https://lookaside.fbsbx.com/file', mime_type: 'image/jpeg', file_size: 5 });
    if (path.startsWith('media-evil')) return reply({ url: 'https://evil.example/file', mime_type: 'image/jpeg' });
    if (path.startsWith('IGSID1')) return reply({ id: 'IGSID1', username: 'maria', name: '' });
    if (path.startsWith('PAGE9/messages')) return reply({ recipient_id: 'IGSID1', message_id: `ig.out${calls.length}` });
    if (path.startsWith('FBPOST/comments')) return reply({ data: [{ id: 'FB_C1', message: 'Nice!', from: { id: 'u', name: 'Lee' }, created_time: '2026-12-01T00:00:00Z', like_count: 2, comments: { data: [{ id: 'FB_C2', message: 'Thank you', from: { id: 'fbpage', name: 'Acme' }, created_time: '2026-12-01T01:00:00Z' }] } }], paging: { next: 'x', cursors: { after: 'NEXT' } } });
    return reply({ id: 'done', success: true });
  };

  const webhook = (path: string, payload: object, secret = testAppSecret) => {
    const body = JSON.stringify(payload);
    return ctx.http().post(api(path)).set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`).send(body);
  };
  const wa = (value: object, secret?: string) => webhook('/whatsapp/webhook', {
    object: 'whatsapp_business_account', entry: [{ id: '999888777', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111222333' }, ...value } }] }],
  }, secret);
  const incoming = (id: string, extra: object = { type: 'text', text: { body: 'Hello there' } }, from = '15550109999') =>
    wa({ contacts: [{ wa_id: from, profile: { name: 'Jo Park' } }], messages: [{ from, id, timestamp: String(now()), ...extra }] });
  const ig = (event: object) => webhook('/social-accounts/webhooks/facebook', { object: 'instagram', entry: [{ id: 'IG1', time: Date.now(), messaging: [{ sender: { id: 'IGSID1' }, recipient: { id: 'IG1' }, timestamp: Date.now(), ...event }] }] });
  const list = async (user = owner) => (await as(user).get(`/inbox/conversations?workspaceId=${workspaceId}`).expect(200)).body.data.data as any[];
  const thread = async (id: string) => (await as(owner).get(`/inbox/conversations/${id}/messages`).expect(200)).body.data.data as any[];

  beforeAll(async () => {
    globalThis.fetch = play as typeof fetch;
    ctx = await startApp('channels');
    [owner, stranger, viewer] = [await ctx.signUp('owner'), await ctx.signUp('stranger'), await ctx.signUp('viewer')];
    workspaceId = (await as(owner).get('/workspaces').expect(200)).body.data[0]._id;
    await model('Workspace').updateOne({ _id: workspaceId }, { $push: { members: { userId: new Types.ObjectId(viewer.id), role: 'viewer' } } });
    await model('Plan').deleteMany({});
  }, 60000);
  afterAll(async () => { globalThis.fetch = original; await ctx?.stop(); });
  beforeEach(() => { calls.length = 0; overrides = {}; });

  it('has no way to claim an account without proving ownership', async () => {
    await as(owner).post('/social-accounts/connect', { workspaceId, platform: 'facebook', platformAccountId: 'someone-elses-page', accountName: 'x', accessToken: 'junk' }).expect(404);
    await as(owner).post('/whatsapp/connect', { workspaceId, ...connectBody, phoneNumberId: '444555666' }).expect(400);
    overrides = { '999888777/phone_numbers': { status: 400, json: { error: { code: 100, message: 'Unsupported get request.' } } } };
    await as(owner).post('/whatsapp/connect', { workspaceId, ...connectBody }).expect(400);
    expect(await model('SocialAccount').countDocuments()).toBe(0);
  });

  it('connects a number for people who manage the workspace, without exposing the token', async () => {
    await as(stranger).post('/whatsapp/connect', { workspaceId, ...connectBody }).expect(403);
    await as(viewer).post('/whatsapp/connect', { workspaceId, ...connectBody }).expect(403);
    expect(calls).toHaveLength(0);
    const { body } = await as(owner).post('/whatsapp/connect', { workspaceId, ...connectBody, accessToken: ' wa-token ' }).expect(201);
    numberId = body.data._id;
    expect(body.data).toMatchObject({ platform: 'whatsapp', accountName: 'Acme Shop', metadata: { webhooksSubscribed: true } });
    expect(JSON.stringify(body)).not.toMatch(/wa-token|TokenEncrypted/);
    expect((await as(owner).get('/social-accounts/platforms')).body.data).toContainEqual({ platform: 'whatsapp', available: true });
  });

  it('answers the verification request with the bare challenge', async () => {
    const res = await ctx.http().get(api('/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345')).expect(200);
    expect(res.text).toBe('12345');
    await ctx.http().get(api('/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345')).expect(401);
  });

  it('rejects forged webhooks and stores a real message once', async () => {
    await wa({ messages: [] }, 'wrong-secret').expect(401);
    await incoming('wamid.1').expect(200);
    await incoming('wamid.1').expect(200);
    const [conversation] = await list();
    expect(conversation).toMatchObject({ platform: 'whatsapp', participantName: 'Jo Park', lastMessageText: 'Hello there', unreadCount: 1, canReply: true });
    expect(await thread(conversation._id)).toHaveLength(1);
    expect(await model('Notification').countDocuments({ title: 'New WhatsApp message from Jo Park' })).toBe(1);
    await as(stranger).get(`/inbox/conversations/${conversation._id}/messages`).expect(403);
  });

  it('replies, then follows delivery forward only and explains failures', async () => {
    const [conversation] = await list();
    await as(viewer).post(`/inbox/conversations/${conversation._id}/messages`, { text: 'Hi' }).expect(403);
    const { body } = await as(owner).post(`/inbox/conversations/${conversation._id}/messages`, { text: 'Hi Jo' }).expect(201);
    const sent = calls.find((c) => c.path === '111222333/messages')!;
    expect(sent).toMatchObject({ auth: 'Bearer wa-token', body: { to: '15550109999', type: 'text', text: { body: 'Hi Jo' } } });
    const id = body.data.platformMessageId;
    const status = (s: string, extra = {}) => wa({ statuses: [{ id, status: s, timestamp: String(now()), ...extra }] }).expect(200);
    const current = async () => (await thread(conversation._id)).at(-1);
    await status('read');
    await status('delivered');
    await status('failed');
    expect((await current()).status).toBe('read');

    const second = (await as(owner).post(`/inbox/conversations/${conversation._id}/messages`, { text: 'Again' }).expect(201)).body.data.platformMessageId;
    await wa({ statuses: [{ id: second, status: 'failed', timestamp: String(now()), errors: [{ code: 131026, title: 'Undeliverable' }] }] }).expect(200);
    expect(await current()).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('may not use WhatsApp') });
  });

  it('marks messages as read on WhatsApp only for people who can reply', async () => {
    await incoming('wamid.2').expect(200);
    const [conversation] = await list();
    await as(viewer).patch(`/inbox/conversations/${conversation._id}/read`).expect(200);
    expect(calls.some((c) => c.body?.status === 'read')).toBe(false);
    await as(owner).patch(`/inbox/conversations/${conversation._id}/read`).expect(200);
    for (let i = 0; i < 40 && !calls.some((c) => c.body?.status === 'read'); i++) await new Promise((r) => setTimeout(r, 25));
    expect(calls.find((c) => c.body?.status === 'read')?.body.message_id).toBe('wamid.2');
  });

  it('opens received files through the API, for members only and from Meta only', async () => {
    await incoming('wamid.3', { type: 'image', image: { id: 'media-1', mime_type: 'image/jpeg', caption: 'Look' } }).expect(200);
    await incoming('wamid.4', { type: 'image', image: { id: 'media-evil', mime_type: 'image/jpeg' } }).expect(200);
    const [conversation] = await list();
    const messages = await thread(conversation._id);
    const file = messages.find((m) => m.platformMessageId === 'wamid.3');
    expect(file).toMatchObject({ text: 'Look', attachments: [{ type: 'image', mediaId: 'media-1' }] });
    const res = await as(owner).get(`/inbox/messages/${file._id}/attachments/0`).expect(200);
    expect(res.headers).toMatchObject({ 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'content-disposition': expect.stringContaining('attachment') });
    expect(res.body.toString()).toBe('PHOTO');
    await as(stranger).get(`/inbox/messages/${file._id}/attachments/0`).expect(403);
    await as(owner).get(`/inbox/messages/${file._id}/attachments/7`).expect(404);
    await as(owner).get(`/inbox/messages/${messages.find((m) => m.platformMessageId === 'wamid.4')._id}/attachments/0`).expect(400);
  });

  it('keeps other kinds of messages readable and ignores reactions', async () => {
    await incoming('wamid.5', { type: 'location', location: { latitude: 1.5, longitude: 2.5, name: 'Cafe' } }).expect(200);
    await incoming('wamid.6', { type: 'reaction', reaction: { emoji: '👍' } }).expect(200);
    await incoming('wamid.7', { type: 'something_new' }).expect(200);
    const messages = await thread((await list())[0]._id);
    expect(messages.find((m) => m.platformMessageId === 'wamid.5').text).toBe('Cafe\nhttps://www.google.com/maps?q=1.5,2.5');
    expect(messages.some((m) => m.platformMessageId === 'wamid.6')).toBe(false);
    expect(messages.some((m) => m.platformMessageId === 'wamid.7')).toBe(true);
  });

  it('never turns an anonymous WhatsApp id into a phone number', async () => {
    await wa({ contacts: [{ user_id: 'US.13491208655302741918', profile: { name: 'Hidden' } }], messages: [{ from_user_id: 'US.13491208655302741918', id: 'wamid.8', timestamp: String(now()), type: 'text', text: { body: 'Hi' } }] }).expect(200);
    const hidden = (await list()).find((c) => c.participantName === 'Hidden');
    expect(hidden.canReply).toBe(false);
    calls.length = 0;
    await as(owner).post(`/inbox/conversations/${hidden._id}/messages`, { text: 'Hi' }).expect(400);
    await as(owner).post(`/whatsapp/accounts/${numberId}/template-messages`, { conversationId: hidden._id, name: 'order_ready', language: 'en_US', body: ['a', 'b'] }).expect(400);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('after 24 hours accepts only an approved template with every blank filled in', async () => {
    const conversation = (await list()).find((c) => c.participantName === 'Jo Park');
    await model('Conversation').updateOne({ _id: conversation._id }, { lastInboundAt: new Date(Date.now() - 25 * 3_600_000) });
    expect((await as(owner).post(`/inbox/conversations/${conversation._id}/messages`, { text: 'Hi' }).expect(400)).body.message).toContain('approved template');

    const templates = (await as(owner).get(`/whatsapp/accounts/${numberId}/templates`).expect(200)).body.data;
    expect(templates.map((t: any) => [t.name, t.bodyVariables, !!t.unsupported])).toEqual([['order_ready', ['1', '2'], false], ['photo_promo', [], true]]);
    await as(viewer).get(`/whatsapp/accounts/${numberId}/templates`).expect(403);
    await as(stranger).post(`/whatsapp/accounts/${numberId}/template-messages`, { to: '+1 555 010 9999', name: 'order_ready', language: 'en_US', body: ['a', 'b'] }).expect(403);

    const send = (extra: object) => as(owner).post(`/whatsapp/accounts/${numberId}/template-messages`, { name: 'order_ready', language: 'en_US', body: ['Jo', '#12'], ...extra });
    await send({ to: '555' }).expect(400);
    await send({ to: '+1 555 010 9999', body: ['Jo', ' '] }).expect(400);
    await send({ to: '+1 555 010 9999', name: 'photo_promo', body: [] }).expect(400);
    await send({ to: '+1 555 010 9999', name: 'waiting', body: [] }).expect(400);
    const { body } = await send({ to: '+1 555 010 9999' }).expect(201);
    expect(body.data.conversationId).toBe(conversation._id);
    expect(body.data.sentMessage.text).toBe('Hi Jo, order #12 is ready. Thanks Jo!\n\nAcme');
    expect(calls.at(-1)!.body.template).toEqual({ name: 'order_ready', language: { code: 'en_US' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Jo' }, { type: 'text', text: '#12' }] }] });
  });

  it('asks for a reconnect when WhatsApp rejects the token', async () => {
    overrides = { '999888777/message_templates': { status: 401, json: { error: { code: 190, message: 'Session expired' } } } };
    expect((await as(owner).get(`/whatsapp/accounts/${numberId}/templates`).expect(400)).body.message).toContain('Connect the number again');
    expect((await model('SocialAccount').findById(numberId)).status).toBe('needs_reauth');
    await as(owner).post('/whatsapp/connect', { workspaceId, ...connectBody }).expect(201);
    expect((await model('SocialAccount').findById(numberId)).status).toBe('active');
  });

  it('receives, answers and unsends Instagram messages', async () => {
    await ctx.connectAccount(owner.id, { workspaceId, platform: 'instagram', platformAccountId: 'IG1', accountName: 'Acme IG', metadata: { facebookPageId: 'PAGE9', webhooksSubscribed: true } });
    await ig({ message: { mid: 'ig.1', text: 'Is this in stock?' } }).expect(200);
    await ig({ message: { mid: 'ig.1', text: 'Is this in stock?' } }).expect(200);
    const conversation = (await list()).find((c) => c.platform === 'instagram');
    expect(conversation).toMatchObject({ participantName: '@maria', unreadCount: 1, canReply: true });
    await as(owner).post(`/inbox/conversations/${conversation._id}/messages`, { text: '🎁'.repeat(300) }).expect(400);
    const { body } = await as(owner).post(`/inbox/conversations/${conversation._id}/messages`, { text: 'Yes!' }).expect(201);
    expect(calls.find((c) => c.path.startsWith('PAGE9/messages'))?.body).toMatchObject({ recipient: { id: 'IGSID1' }, message: { text: 'Yes!' } });

    await ig({ read: { mid: body.data.platformMessageId } }).expect(200);
    await ig({ message: { mid: 'ig.1', is_deleted: true } }).expect(200);
    const messages = await thread(conversation._id);
    expect(messages.map((m) => [m.text, m.status, m.unsent])).toEqual([['', 'received', true], ['Yes!', 'read', false]]);
  });

  describe('comments', () => {
    let postId: string;
    const accounts: Record<string, string> = {};
    const key = (platform: string, id: string) => toCommentKey({ postId, accountId: accounts[platform] }, id);
    const query = (platform: string) => `postId=${postId}&accountId=${accounts[platform]}`;

    beforeAll(async () => {
      for (const [platform, id] of [['facebook', 'fbpage'], ['threads', 'threads1']]) {
        accounts[platform] = (await ctx.connectAccount(owner.id, { workspaceId, platform, platformAccountId: id, accountName: platform }))._id.toString();
      }
      const ids: Record<string, string> = { facebook: 'FBPOST', threads: 'T_POST' };
      postId = (await model('Post').create({
        workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), baseContent: 'Launch', status: 'published',
        targets: [...Object.keys(accounts).map((platform) => ({ accountId: new Types.ObjectId(accounts[platform]), platform, status: 'published', externalPostId: ids[platform], publishedAt: new Date() }))],
      }))._id.toString();
    });

    it('lists published posts per account and hides them from other workspaces', async () => {
      const { body } = await as(owner).get(`/comments/posts?workspaceId=${workspaceId}`).expect(200);
      expect(body.data.meta.total).toBe(2);
      expect(body.data.data.map((p: any) => p.platform).sort()).toEqual(['facebook', 'threads']);
      await as(stranger).get(`/comments/posts?workspaceId=${workspaceId}`).expect(403);
      await as(stranger).get(`/comments?${query('facebook')}`).expect(403);
    });

    it('reads Facebook comments with replies, and Threads discussions as two levels', async () => {
      const fb = (await as(viewer).get(`/comments?${query('facebook')}`).expect(200)).body.data;
      expect(fb).toMatchObject({ after: 'NEXT', comments: [{ id: key('facebook', 'FB_C1'), author: 'Lee', likes: 2, mine: false, replies: [{ id: key('facebook', 'FB_C2'), mine: true }] }] });
      const threads = (await as(owner).get(`/comments?${query('threads')}`).expect(200)).body.data;
      expect(threads.comments).toMatchObject([{ id: key('threads', 'r1'), author: '@kim', hidden: true, replies: [{ id: key('threads', 'r2') }] }]);
    });

    it('replies, hides and deletes only with permission to', async () => {
      const target = { postId, accountId: accounts.facebook };
      await as(viewer).post(`/comments/${key('facebook', 'FB_C1')}/reply`, { ...target, text: 'Thanks' }).expect(403);
      await as(viewer).patch(`/comments/${key('facebook', 'FB_C1')}`, { ...target, hidden: true }).expect(403);
      await as(viewer).delete(`/comments/${key('facebook', 'FB_C1')}?${query('facebook')}`).expect(403);
      await as(owner).post(`/comments/${key('facebook', 'FB_C1')}/reply`, { ...target, text: '   ' }).expect(400);
      await as(owner).post(`/comments/${encodeURIComponent('../me?x=')}/reply`, { ...target, text: 'x' }).expect(400);
      // The post itself, and comments of another account, are valid ids on the platform but not here.
      await as(owner).delete(`/comments/FBPOST?${query('facebook')}`).expect(400);
      await as(owner).delete(`/comments/FBPOST.${key('facebook', 'FB_C1').split('.')[1]}?${query('facebook')}`).expect(404);
      await as(owner).delete(`/comments/${key('threads', 'r1')}?${query('facebook')}`).expect(404);
      expect(calls).toHaveLength(0);

      await as(owner).post(`/comments/${key('facebook', 'FB_C1')}/reply`, { ...target, text: 'Thanks' }).expect(201);
      await as(owner).patch(`/comments/${key('facebook', 'FB_C1')}`, { ...target, hidden: true }).expect(200);
      await as(owner).delete(`/comments/${key('facebook', 'FB_C1')}?${query('facebook')}`).expect(200);
      expect(calls.map((c) => [c.method, c.path.split('?')[0], c.body])).toEqual([
        ['POST', 'FB_C1/comments', { message: 'Thanks' }], ['POST', 'FB_C1', { is_hidden: true }], ['DELETE', 'FB_C1', undefined],
      ]);
    });

    it('replies and hides on Threads, and says that deleting is not possible there', async () => {
      const target = { postId, accountId: accounts.threads };
      await as(owner).post(`/comments/${key('threads', 'r1')}/reply`, { ...target, text: 'Hey' }).expect(201);
      expect(calls[0]).toMatchObject({ path: 'threads1/threads', body: { reply_to_id: 'r1', text: 'Hey' } });
      await as(owner).patch(`/comments/${key('threads', 'r1')}`, { ...target, hidden: false }).expect(200);
      expect(calls.at(-1)).toMatchObject({ path: 'r1/manage_reply', body: { hide: false } });
      await as(owner).delete(`/comments/${key('threads', 'r1')}?${query('threads')}`).expect(400);
    });

    it('explains a missing permission', async () => {
      overrides = { 'FBPOST/comments': { status: 403, json: { error: { code: 10, message: '(#10) requires pages_read_user_content' } } } };
      expect((await as(owner).get(`/comments?${query('facebook')}`).expect(400)).body.message).toContain('Reconnect it and allow access to comments');
    });
  });

  it('keeps a shared Page subscribed until the last connection is removed', async () => {
    const ids = (await model('SocialAccount').find({ 'metadata.facebookPageId': 'PAGE9' })).map((a) => a._id.toString());
    const page = (await ctx.connectAccount(owner.id, { workspaceId, platform: 'facebook', platformAccountId: 'PAGE9', accountName: 'Acme' }))._id.toString();
    calls.length = 0;
    await as(owner).delete(`/social-accounts/${page}`).expect(200);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
    await as(owner).delete(`/social-accounts/${ids[0]}`).expect(200);
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path.split('?')[0])).toEqual(['PAGE9/subscribed_apps']);
  });
});
