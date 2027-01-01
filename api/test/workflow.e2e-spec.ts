import { Types } from 'mongoose';
import { api, startApp, testMongoUri } from './app.harness';
import { DailyAnalyticsService } from '../src/modules/analytics/daily-analytics.service';
import { SchedulerService } from '../src/modules/scheduler/scheduler.service';

const DAY = 86_400_000;

(testMongoUri ? describe : describe.skip)('Approval, analytics history, social sign-in and cron (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let owner: any, editor: any, approver: any, stranger: any;
  let workspaceId: string, accountId: string;
  const calls: string[] = [];
  const nock = { ai: '', google: {} as any, facebook: {} as any };
  const blocked = globalThis.fetch;
  const as = (user: any) => ctx.as(user.token);
  const soon = () => new Date(Date.now() + 2 * 3_600_000).toISOString();
  const draft = (extra: object = {}) => ({ workspaceId, baseContent: 'Our new menu is here', targets: [{ accountId, platform: 'facebook' }], ...extra });
  const notices = async (user: any) => (await ctx.model('Notification').find({ userId: new Types.ObjectId(user.id), eventType: 'approval' }).sort({ createdAt: 1 }).lean()).map((n: any) => n.title);
  const setting = (requireApproval: boolean) => as(owner).patch(`/workspaces/${workspaceId}`, { requireApproval }).expect(200);

  beforeAll(async () => {
    Object.assign(process.env, {
      GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gs', GOOGLE_CALLBACK_URL: 'http://localhost/api/v1/auth/google/callback',
      META_APP_ID: 'fid', FACEBOOK_LOGIN_CALLBACK_URL: 'http://localhost/api/v1/auth/facebook/callback', CRON_SECRET: 'cron-secret-cron-secret', GEMINI_API_KEY: 'k', META_GRAPH_VERSION: 'v21.0',
    });
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.startsWith('https://oauth2.googleapis.com/token')) return String(init?.body).includes('code=bad') ? json({ error: 'invalid_grant' }, 400) : json({ access_token: 'g' });
      if (url.startsWith('https://openidconnect.googleapis.com/')) return json(nock.google);
      if (url.includes('generativelanguage')) return json({ candidates: [{ content: { parts: [{ text: nock.ai }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 } });
      if (url.startsWith('https://graph.facebook.com/')) {
        const path = url.slice('https://graph.facebook.com/v21.0/'.length);
        calls.push(`${method} ${path.split('?')[0]}`);
        if (path.startsWith('oauth/access_token')) return json({ access_token: 'f' });
        if (path.startsWith('me?')) return json(nock.facebook);
        if (method === 'POST') return json({ id: 'PAGE_1' });
        if (path.startsWith('IG/insights?metric=follower_demographics')) return json({ data: [{ total_value: { breakdowns: [{ results: [{ dimension_values: ['THIS_MONTH', 'BD'], value: 300 }, { dimension_values: ['US'], value: 100 }] }] } }] });
        if (path.startsWith('PAGE/insights')) return json({ data: [{ name: 'page_post_engagements', values: [{ value: 12 }] }, { name: 'page_media_view', values: [{ value: 340 }] }] });
        if (path.startsWith('PAGE?')) return json({ id: 'PAGE', name: 'Page', followers_count: 500 });
        if (path.startsWith('PAGE_')) return json({ id: 'PAGE_1', reactions: { summary: { total_count: 7 } }, comments: { summary: { total_count: 2 } }, permalink_url: 'https://facebook.com/1' });
        return json({ error: { code: 100, message: 'Unknown' } }, 400);
      }
      return blocked(input, init);
    };
    ctx = await startApp('workflow');
    for (const [name, set] of [['owner', (u: any) => { owner = u; }], ['editor', (u: any) => { editor = u; }], ['approver', (u: any) => { approver = u; }], ['stranger', (u: any) => { stranger = u; }]] as const) set(await ctx.signUp(name));
    workspaceId = (await as(owner).get('/workspaces').expect(200)).body.data[0]._id;
    await ctx.model('Workspace').updateOne({ _id: workspaceId }, { $push: { members: { $each: [{ userId: new Types.ObjectId(editor.id), role: 'editor' }, { userId: new Types.ObjectId(approver.id), role: 'approver' }] } } });
    const { encryptToken } = require('../src/common/utils');
    accountId = String((await ctx.model('SocialAccount').create({
      workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), platform: 'facebook', accountName: 'Page', platformAccountId: 'PAGE', accessTokenEncrypted: encryptToken('t'), metadata: { connectionType: 'page' },
    }))._id);
  }, 60_000);
  afterAll(async () => { globalThis.fetch = blocked; await ctx?.stop(); });

  describe('post approval', () => {
    it('leaves workspaces without reviews as they were, and only managers can turn reviews on', async () => {
      const { body } = await as(editor).post('/posts', draft({ scheduledAt: soon() })).expect(201);
      expect(body.data.status).toBe('scheduled');
      await as(editor).patch(`/workspaces/${workspaceId}`, { requireApproval: true }).expect(403);
      await setting(true);
    });

    it("holds an editor's post, tells the reviewers, and publishes nothing", async () => {
      calls.length = 0;
      const { body } = await as(editor).post('/posts', draft({ publishNow: true })).expect(201);
      expect(body.data.status).toBe('pending_approval');
      expect(calls).toEqual([]);
      expect(await notices(owner)).toEqual(['A post needs your approval']);
      expect(await notices(approver)).toEqual(['A post needs your approval']);
      expect(await notices(editor)).toEqual([]);
      const id = body.data._id;
      await as(editor).post(`/publishing/posts/${id}/publish-now`).expect(400);
      await as(editor).post(`/posts/${id}/approve`, { version: body.data.updatedAt }).expect(403);
      await as(stranger).post(`/posts/${id}/approve`, { version: body.data.updatedAt }).expect(403);
      const approved = await as(approver).post(`/posts/${id}/approve`, { version: body.data.updatedAt }).expect(200);
      expect(approved.body.data).toMatchObject({ status: 'published', approval: { state: 'approved' } });
      expect(calls.filter((c) => c.startsWith('POST'))).toHaveLength(1);
      expect(await notices(editor)).toEqual(['Your post was approved']);
      await as(approver).post(`/posts/${id}/approve`, { version: body.data.updatedAt }).expect(409);
    });

    it('does not approve a version the reviewer has not read', async () => {
      const { body } = await as(editor).post('/posts', draft({ scheduledAt: soon() })).expect(201);
      const id = body.data._id;
      const edited = await as(editor).patch(`/posts/${id}`, { baseContent: 'Something else entirely' }).expect(200);
      expect(edited.body.data.status).toBe('pending_approval');
      await as(approver).post(`/posts/${id}/approve`, { version: body.data.updatedAt }).expect(409);
      const ok = await as(approver).post(`/posts/${id}/approve`, { version: edited.body.data.updatedAt }).expect(200);
      expect(ok.body.data.status).toBe('scheduled');
      // Editing or moving an approved post asks for a new review.
      const moved = await as(editor).patch(`/posts/${id}`, { scheduledAt: new Date(Date.now() + 5 * 3_600_000).toISOString() }).expect(200);
      expect(moved.body.data.status).toBe('pending_approval');
      expect((await as(owner).get(`/posts/summary?workspaceId=${workspaceId}`).expect(200)).body.data.pendingApproval).toBe(1);
      // A reviewer who reschedules it has thereby approved it.
      const byOwner = await as(owner).patch(`/posts/${id}`, { status: 'scheduled', scheduledAt: soon() }).expect(200);
      expect(byOwner.body.data).toMatchObject({ status: 'scheduled', approval: { state: 'approved' } });
    });

    it('sends a post back with a reason', async () => {
      const { body } = await as(editor).post('/posts', draft({ scheduledAt: soon() })).expect(201);
      const id = body.data._id;
      await as(approver).post(`/posts/${id}/reject`, { version: body.data.updatedAt, note: '  ' }).expect(400);
      const sent = await as(approver).post(`/posts/${id}/reject`, { version: body.data.updatedAt, note: 'Add the price' }).expect(200);
      expect(sent.body.data).toMatchObject({ status: 'draft', approval: { state: 'rejected', note: 'Add the price' } });
      expect((await notices(editor)).at(-1)).toBe('Your post needs changes');
      const again = await as(editor).post(`/publishing/posts/${id}/publish-now`).expect(200);
      expect(again.body.data.status).toBe('pending_approval');
    });

    it('asks for a decision when the planned time passed during review, and the scheduler ignores waiting posts', async () => {
      const { body } = await as(editor).post('/posts', draft({ scheduledAt: soon() })).expect(201);
      await ctx.model('Post').collection.updateOne({ _id: new Types.ObjectId(body.data._id) }, { $set: { scheduledAt: new Date(Date.now() - 60_000) } });
      calls.length = 0;
      await ctx.app.get(SchedulerService).processDueScheduledPosts();
      expect(calls).toEqual([]);
      await as(owner).post(`/posts/${body.data._id}/approve`, { version: body.data.updatedAt }).expect(400);
      const now = await as(owner).post(`/posts/${body.data._id}/approve`, { version: body.data.updatedAt, publishNow: true }).expect(200);
      expect(now.body.data.status).toBe('published');
    });

    it("needs no review for a reviewer's own post", async () => {
      expect((await as(owner).post('/posts', draft({ publishNow: true })).expect(201)).body.data.status).toBe('published');
      await setting(false);
    });
  });

  describe('analytics', () => {
    it('stores yesterday once, with unknown numbers left empty', async () => {
      const daily = ctx.app.get(DailyAnalyticsService);
      const first = await daily.collect();
      expect(first.accounts).toBe(1);
      expect(first.posts).toBeGreaterThan(0);
      expect((await daily.collect()).accounts).toBe(0);
      const rows = await ctx.model('AnalyticsSnapshot').find().lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ followers: 500, views: 340, engagements: 12, shares: null });
      const post: any = await ctx.model('Post').findOne({ status: 'published' }).lean();
      expect(post.targets[0].engagement).toBe(9);
      const history = (await as(editor).get(`/analytics/history?workspaceId=${workspaceId}&timeframe=7d`).expect(200)).body.data;
      expect(history).toHaveLength(7);
      expect(history.at(-1)).toMatchObject({ followers: 500, views: 340, engagements: 12 });
      expect(history[0]).toMatchObject({ followers: null, views: null });
      await as(stranger).get(`/analytics/history?workspaceId=${workspaceId}`).expect(403);
    });

    it('recommends times only from enough posts, in the viewer\'s time zone', async () => {
      const path = `/analytics/best-times?workspaceId=${workspaceId}&timezone=Asia/Dhaka`;
      expect((await as(owner).get(path).expect(200)).body.data).toMatchObject({ times: [] });
      await as(owner).get(`/analytics/best-times?workspaceId=${workspaceId}&timezone=Mars/Base`).expect(400);
      // Tuesdays 13:00 UTC (19:00 in Dhaka) do well; Fridays 03:00 UTC do not.
      const week = 7 * DAY;
      const tuesday = Math.floor((Date.now() - 2 * week) / week) * week + 5 * DAY + 13 * 3_600_000;
      const post = (at: number, engagement: number) => ({ workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), baseContent: 'x', status: 'published', publishedAt: new Date(at), targets: [{ accountId: new Types.ObjectId(accountId), platform: 'facebook', status: 'published', publishedAt: new Date(at), engagement }] });
      await ctx.model('Post').insertMany([0, 1, 2, 3, 4, 5].flatMap((n) => [post(tuesday - n * week, 30), post(tuesday - n * week - 4 * DAY - 10 * 3_600_000, 10)]));
      const { body } = await as(owner).get(path).expect(200);
      expect(body.data.analyzedPosts).toBe(12);
      expect(body.data.times).toEqual([{ day: 'Tuesday', fromHour: 18, toHour: 21, posts: 6, comparedToUsual: 50 }]);
    });

    it('shows follower countries, or says why there are none', async () => {
      const path = `/analytics/audience?workspaceId=${workspaceId}`;
      expect((await as(owner).get(path).expect(200)).body.data).toMatchObject({ countries: [], note: expect.stringContaining('Connect one') });
      const { encryptToken } = require('../src/common/utils');
      await ctx.model('SocialAccount').create({ workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), platform: 'instagram', accountName: 'Gram', platformAccountId: 'IG', accessTokenEncrypted: encryptToken('t') });
      expect((await as(owner).get(path).expect(200)).body.data).toEqual({ note: null, countries: [{ country: 'BD', followers: 300, percentage: 75 }, { country: 'US', followers: 100, percentage: 25 }] });
    });

    it('analyses sentiment on request and refuses made-up answers', async () => {
      const run = () => as(owner).post('/analytics/sentiment', { workspaceId });
      await run().expect(400);
      await ctx.model('Message').insertMany(Array.from({ length: 6 }, (_, i) => ({ workspaceId: new Types.ObjectId(workspaceId), conversationId: new Types.ObjectId(), socialAccountId: new Types.ObjectId(accountId), platform: 'facebook', direction: 'inbound', senderId: 'a', recipientId: 'b', platformMessageId: `m${i}`, text: `hello ${i}`, sentAt: new Date() })));
      nock.ai = '{"positive": 90, "neutral": 5, "negative": 5}';
      await run().expect(503);
      nock.ai = '```json\n{"positive": 4, "neutral": 1, "negative": 1, "themes": ["Delivery"]}\n```';
      expect((await run().expect(200)).body.data.report).toMatchObject({ positive: 4, themes: ['Delivery'] });
      expect((await as(editor).get(`/analytics/sentiment?workspaceId=${workspaceId}`).expect(200)).body.data.report).toMatchObject({ negative: 1 });
      await as(approver).post('/analytics/sentiment', { workspaceId }).expect(403);
      const usage: any = await ctx.model('AiUsage').findOne({ feature: 'sentiment' }).lean();
      expect(usage.prompt).not.toContain('hello');
    });
  });

  describe('sign-in with Google and Facebook', () => {
    const nonce = 'a'.repeat(32);
    const begin = async (provider: string) => {
      const res = await ctx.http().get(api(`/auth/${provider}/start?nonce=${nonce}`)).expect(302);
      return { cookie: (res.headers['set-cookie'] as any)[0].split(';')[0], state: new URL(res.headers.location).searchParams.get('state')! };
    };
    const finish = async (provider: string, query = 'code=ok') => {
      const { cookie, state } = await begin(provider);
      return (await ctx.http().get(api(`/auth/${provider}/callback?${query}&state=${state}`)).set('Cookie', cookie).expect(302)).headers.location;
    };
    const complete = (code: string, with_ = nonce) => ctx.http().post(api('/auth/social/complete')).send({ code, nonce: with_ });
    const codeIn = (location: string) => location.split('#code=')[1];

    it('offers only what is configured and refuses anything unexpected', async () => {
      expect((await ctx.http().get(api('/auth/providers')).expect(200)).body.data).toEqual(['google', 'facebook']);
      await ctx.http().get(api('/auth/myspace/start?nonce=' + nonce)).expect(400);
      await ctx.http().get(api('/auth/google/start')).expect(400);
      const { cookie } = await begin('google');
      expect((await ctx.http().get(api('/auth/google/callback?code=ok&state=forged')).set('Cookie', cookie).expect(302)).headers.location).toMatch(/problem=expired$/);
      expect(await finish('google', 'error=access_denied')).toMatch(/problem=cancelled$/);
      expect(await finish('google', 'code=bad')).toMatch(/problem=failed$/);
    });

    it('creates an account once, and the code works once and only with its nonce', async () => {
      nock.google = { sub: '1', email: 'New@Example.test', email_verified: true, name: 'New Person' };
      const code = codeIn(await finish('google'));
      await complete(code, 'b'.repeat(32)).expect(401);
      const res = await complete(code).expect(200);
      expect(res.body.data.user).toMatchObject({ email: 'new@example.test', name: 'New Person' });
      expect(ctx.cookieOf(res)).toBeTruthy();
      expect(JSON.stringify(res.body)).not.toMatch(/refreshToken|loginCode|password/);
      await as({ token: res.body.data.accessToken }).get('/workspaces').expect(200);
      await complete(code).expect(401);
      await complete(codeIn(await finish('google'))).expect(200);
      expect(await ctx.users.countDocuments({ email: 'new@example.test' })).toBe(1);
    });

    it('links an existing account only when the address was verified', async () => {
      nock.facebook = { id: '9', email: owner.email, name: 'Impostor' };
      expect(await finish('facebook')).toMatch(/problem=use_password$/);
      nock.google = { sub: '2', email: owner.email, email_verified: false };
      expect(await finish('google')).toMatch(/problem=use_password$/);
      nock.google = { sub: '2', email: owner.email, email_verified: true };
      expect((await complete(codeIn(await finish('google'))).expect(200)).body.data.user.id).toBe(owner.id);
      nock.facebook = { id: '10', name: 'No Email' };
      expect(await finish('facebook')).toMatch(/problem=no_email$/);
    });

    it('respects deactivated accounts and closed registration', async () => {
      await ctx.users.updateOne({ email: 'stranger@example.test' }, { status: 'inactive' });
      nock.google = { sub: '3', email: 'stranger@example.test', email_verified: true };
      expect(await finish('google')).toMatch(/problem=blocked$/);
      const { SettingsService } = require('../src/modules/settings/settings.service');
      const spy = jest.spyOn(ctx.app.get(SettingsService) as any, 'getSettings').mockResolvedValue({ registrationsEnabled: false } as never);
      nock.google = { sub: '4', email: 'late@example.test', email_verified: true };
      expect(await finish('google')).toMatch(/problem=closed$/);
      spy.mockRestore();
    });
  });

  it('runs scheduled work for serverless hosts only with the secret', async () => {
    await ctx.http().get(api('/cron/publish')).expect(404);
    await ctx.http().get(api('/cron/publish')).set('Authorization', 'Bearer wrong').expect(404);
    const { body } = await as(owner).post('/posts', draft({ scheduledAt: soon() })).expect(201);
    await ctx.model('Post').collection.updateOne({ _id: new Types.ObjectId(body.data._id) }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });
    const run = await ctx.http().get(api('/cron/publish')).set('Authorization', 'Bearer cron-secret-cron-secret').expect(200);
    expect(run.body.data.processed).toBe(1);
    await ctx.http().get(api('/cron/daily')).set('Authorization', 'Bearer cron-secret-cron-secret').expect(200);
  });
});
