import { Types } from 'mongoose';
import { api, startApp, testMongoUri } from './app.harness';
import { decryptToken, encryptToken } from '../src/common/utils/token-encryption.util';

Object.assign(process.env, {
  TWITTER_CLIENT_ID: 'x-id', TWITTER_CLIENT_SECRET: 'x-secret', PINTEREST_APP_ID: 'p-id', PINTEREST_APP_SECRET: 'p-secret',
  LINKEDIN_CLIENT_ID: '', LINKEDIN_CLIENT_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', TIKTOK_CLIENT_KEY: '', TIKTOK_CLIENT_SECRET: '',
});

const PHOTO = 'https://res.cloudinary.com/demo/image/upload/a.jpg';

(testMongoUri ? describe : describe.skip)('Connecting and posting to other platforms (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let owner: any, stranger: any, workspaceId: string;
  const original = globalThis.fetch;
  let refreshes = 0;
  let tokenReply: () => { status: number; json: unknown };
  const tweets: any[] = [];
  const as = (user: any) => ctx.as(user.token);
  const accounts = () => ctx.model('SocialAccount');

  /** Plays X and Pinterest; everything else stays blocked by the harness. */
  const play = async (input: any, init: any) => {
    const url = String(input);
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status });
    if (url.startsWith('https://api.x.com/2/oauth2/token')) {
      const body = new URLSearchParams(init.body);
      if (body.get('grant_type') === 'authorization_code') return reply({ access_token: 'x-access', refresh_token: 'x-refresh-0', expires_in: 7200 });
      refreshes++;
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { json, status } = tokenReply();
      return reply(json, status);
    }
    if (url.startsWith('https://api.x.com/2/users/me')) return reply({ data: { id: '42', name: 'Acme', username: 'acme' } });
    if (url.startsWith('https://api.x.com/2/tweets')) {
      tweets.push({ auth: new Headers(init.headers).get('authorization'), body: JSON.parse(init.body) });
      return reply({ data: { id: String(tweets.length) } }, 201);
    }
    if (url.startsWith('https://api.pinterest.com/v5/boards')) return reply({ items: [{ id: 'b1', name: 'Ideas' }] });
    return original(input, init);
  };
  const goodToken = () => ({ status: 200, json: { access_token: `x-new-${refreshes}`, refresh_token: `x-refresh-${refreshes}`, expires_in: 7200 } });

  const add = async (platform: string, patch: object = {}) => (await accounts().create({
    userId: new Types.ObjectId(owner.id), workspaceId: new Types.ObjectId(workspaceId), platform, platformAccountId: `${platform}-${new Types.ObjectId()}`,
    accountName: platform, accessTokenEncrypted: encryptToken('old'), refreshTokenEncrypted: encryptToken('x-refresh-0'), ...patch,
  }))._id.toString() as string;
  const post = (accountId: string, platform: string, extra: object = {}) => as(owner).post('/posts', { workspaceId, baseContent: 'Hello', targets: [{ accountId, platform }], publishNow: true, ...extra });

  beforeAll(async () => {
    globalThis.fetch = play as typeof fetch;
    ctx = await startApp('connections');
    owner = await ctx.signUp('owner');
    stranger = await ctx.signUp('stranger');
    workspaceId = (await as(owner).get('/workspaces').expect(200)).body.data[0]._id;
    await ctx.model('Plan').deleteMany({}); // no plan limits here
    await ctx.model('Media').create({ workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), provider: 'cloudinary', publicId: 'a', url: PHOTO, secureUrl: PHOTO, fileName: 'a.jpg', originalName: 'a.jpg', mimeType: 'image/jpeg', resourceType: 'image', size: 10 });
  }, 60000);
  afterAll(async () => { globalThis.fetch = original; await ctx?.stop(); });
  beforeEach(() => { refreshes = 0; tweets.length = 0; tokenReply = goodToken; });

  it('says which platforms this installation can connect', async () => {
    const list = (await as(owner).get('/social-accounts/platforms').expect(200)).body.data;
    const available = Object.fromEntries(list.map((p: any) => [p.platform, p.available]));
    expect(available).toMatchObject({ x: true, pinterest: true, linkedin: false, youtube: false, tiktok: false });
    await as(owner).get(`/social-accounts/oauth/linkedin/authorize?workspaceId=${workspaceId}`).expect(400);
    await ctx.http().get(api('/social-accounts/platforms')).expect(401);
  });

  it('connects X from the consent screen and never returns its tokens', async () => {
    const { authUrl } = (await as(owner).get(`/social-accounts/oauth/x/authorize?workspaceId=${workspaceId}`).expect(200)).body.data;
    const state = new URL(authUrl).searchParams.get('state')!;
    const back = await ctx.http().get(api(`/social-accounts/oauth/x/callback?code=c&state=${encodeURIComponent(state)}`)).expect(302);
    const landing = new URL(back.headers.location);
    expect(landing.origin + landing.pathname + landing.search).toBe('http://localhost:3000/oauth/complete');
    expect(Object.fromEntries(new URLSearchParams(landing.hash.slice(1)))).toEqual({ platform: 'x', display: 'page', code: 'c', state });
    // Opening the callback connects nothing, and a link made by someone else cannot take over the visitor's account.
    expect(await accounts().countDocuments()).toBe(0);
    const answer = { code: 'c', state };
    await ctx.http().post(api('/social-accounts/oauth/x/complete')).send(answer).expect(401);
    await as(stranger).post('/social-accounts/oauth/x/complete', answer).expect(403);
    await as(owner).post('/social-accounts/oauth/x/complete', { ...answer, state: `${state}x` }).expect(400);
    await as(owner).post('/social-accounts/oauth/pinterest/complete', answer).expect(400);
    expect(await accounts().countDocuments()).toBe(0);
    expect((await as(owner).post('/social-accounts/oauth/x/complete', answer).expect(200)).body.data).toMatchObject({ platform: 'x', accountName: 'Acme' });
    const res = await as(owner).get(`/social-accounts?workspaceId=${workspaceId}`).expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ platform: 'x', username: 'acme', status: 'active' });
    expect(JSON.stringify(res.body)).not.toMatch(/x-access|x-refresh|Encrypted/);
    await ctx.http().get(api('/social-accounts/oauth/x/callback?error=access_denied')).expect(302).expect('location', /#.*status=cancelled/);
  });

  it('renews an expired token once for simultaneous posts and stores the new pair', async () => {
    const id = await add('x', { tokenExpiresAt: new Date(Date.now() - 1000) });
    const results = await Promise.all([post(id, 'x'), post(id, 'x')]);
    expect(results.map((r) => r.body.data.status)).toEqual(['published', 'published']);
    expect(refreshes).toBe(1);
    expect(tweets.map((t) => t.auth)).toEqual(['Bearer x-new-1', 'Bearer x-new-1']);
    const saved: any = await accounts().findById(id).lean();
    expect(decryptToken(saved.refreshTokenEncrypted)).toBe('x-refresh-1');
    expect(saved.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now() + 3_600_000);
  });

  it('leaves a token that is still good alone', async () => {
    const id = await add('x', { tokenExpiresAt: new Date(Date.now() + 3_600_000) });
    await post(id, 'x').expect(201);
    expect(refreshes).toBe(0);
  });

  it('keeps the connection during an outage, but asks to reconnect after a refusal', async () => {
    const id = await add('x', { tokenExpiresAt: new Date(Date.now() - 1000) });
    tokenReply = () => ({ status: 503, json: {} });
    expect((await post(id, 'x')).body.data.status).toBe('failed');
    expect((await accounts().findById(id)).status).toBe('active');
    tokenReply = () => ({ status: 400, json: { error: 'invalid_grant' } });
    const refused = (await post(id, 'x')).body.data;
    expect(refused.targets[0].errorMessage).toMatch(/Reconnect/);
    expect((await accounts().findById(id)).status).toBe('expired');
    expect(tweets).toHaveLength(0);
    const alerts = await ctx.model('Notification').find({ eventType: 'reconnect_required', accountIds: id }).lean();
    expect(alerts).toHaveLength(1);
    expect((alerts[0] as any).title).toBe('Reconnect your X account');
  });

  it('warns before a connection without renewal ends, without switching it off', async () => {
    const id = await add('linkedin', { tokenExpiresAt: new Date(Date.now() + 3 * 86_400_000), refreshTokenEncrypted: undefined });
    await as(owner).post(`/social-accounts/${id}/refresh`).expect(400);
    expect((await accounts().findById(id)).status).toBe('active');
    expect(await ctx.model('Notification').countDocuments({ eventType: 'reconnect_required', accountIds: id })).toBe(1);
  });

  it('lists Pinterest boards for members only', async () => {
    const id = await add('pinterest');
    expect((await as(owner).get(`/social-accounts/${id}/publish-options`).expect(200)).body.data).toEqual({ boards: [{ id: 'b1', name: 'Ideas' }] });
    await as(stranger).get(`/social-accounts/${id}/publish-options`).expect(403);
    await as(owner).get('/social-accounts/nonsense/publish-options').expect(400);
  });

  it('checks platform rules before anything is sent, but lets unfinished drafts be saved', async () => {
    const id = await add('pinterest');
    const target = { accountId: id, platform: 'pinterest' };
    await post(id, 'pinterest').expect(400);
    await post(id, 'pinterest', { mediaUrls: [PHOTO] }).expect(400).expect(/board/);
    const draft = (await as(owner).post('/posts', { workspaceId, baseContent: 'Later', targets: [target], status: 'draft' }).expect(201)).body.data;
    const when = new Date(Date.now() + 3_600_000).toISOString();
    await as(owner).patch(`/posts/${draft._id}`, { status: 'scheduled', scheduledAt: when }).expect(400);
    await as(owner).patch(`/posts/${draft._id}`, { status: 'scheduled', scheduledAt: when, mediaUrls: [PHOTO], targets: [{ ...target, options: { boardId: 'b1' } }] }).expect(200);
  });

  it("does not let an edit reach another workspace's account or fake a published status", async () => {
    const mine = await add('x');
    const draft = (await as(owner).post('/posts', { workspaceId, baseContent: 'Mine', targets: [{ accountId: mine, platform: 'x' }] }).expect(201)).body.data;
    const foreign = (await accounts().create({ userId: new Types.ObjectId(stranger.id), workspaceId: new Types.ObjectId(), platform: 'x', platformAccountId: 'theirs', accountName: 'Theirs', accessTokenEncrypted: encryptToken('t') }))._id.toString();
    await as(owner).patch(`/posts/${draft._id}`, { targets: [{ accountId: foreign, platform: 'x' }] }).expect(400);
    await as(owner).patch(`/posts/${draft._id}`, { status: 'published' }).expect(400);
    await as(owner).patch(`/posts/${draft._id}`, { mediaUrls: ['http://169.254.169.254/'] }).expect(400);
    await as(owner).patch(`/posts/${draft._id}`, { mediaUrls: ['https://res.cloudinary.com/someone-else/image/upload/b.jpg'] }).expect(400).expect(/media library/);
    const saved: any = await ctx.model('Post').findById(draft._id).lean();
    expect(saved).toMatchObject({ status: 'draft' });
    expect(saved.targets[0].accountId.toString()).toBe(mine);
  });

  it('never resends to an account that already received the post', async () => {
    const id = await add('x');
    const sent = (await post(id, 'x').expect(201)).body.data;
    await ctx.model('Post').updateOne({ _id: sent._id }, { status: 'partially_published' });
    await as(owner).patch(`/posts/${sent._id}`, { targets: [{ accountId: id, platform: 'x' }] }).expect(400);
  });
});
