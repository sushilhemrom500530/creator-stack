import request from 'supertest';
import { createHmac } from 'crypto';
import { Model, Types } from 'mongoose';
import { api, startApp, testAppSecret as appSecret, testMongoUri, testPassword as password } from './app.harness';

(testMongoUri ? describe : describe.skip)('Security: auth, roles and workspace permissions (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let users: Model<any>, workspaces: Model<any>, posts: Model<any>, accounts: Model<any>, auditLogs: Model<any>;
  let mails: Awaited<ReturnType<typeof startApp>>['mails'];
  const http = () => ctx.http();
  const as = (token: string) => ctx.as(token);
  const login = (email: string, pass?: string) => ctx.login(email, pass);
  const signUp = (name: string, roles?: string[]) => ctx.signUp(name, roles);
  const cookieOf = (res: request.Response) => ctx.cookieOf(res);

  beforeAll(async () => {
    ctx = await startApp('security');
    ({ users, mails } = ctx);
    [workspaces, posts, accounts, auditLogs] = ['Workspace', 'Post', 'SocialAccount', 'AuditLog'].map(ctx.model);
    // Plan limits have their own suite.
    await ctx.model('Plan').deleteMany({});
  }, 60000);

  afterAll(() => ctx?.stop());

  describe('password reset', () => {
    it('refuses the token handed out by forgot-password until the code is verified', async () => {
      const victim = await signUp('victim');
      const { body } = await http().post(api('/auth/forgot-password')).send({ email: victim.email }).expect(200);
      const token = body.data.resetToken;
      await http().post(api('/auth/reset-password')).send({ resetToken: token, newPassword: 'attacker-pass' }).expect(400);
      const payload = Buffer.from(token.split('.')[1], 'base64url').toString();
      expect(payload).not.toContain(mails.at(-1)!.otp);
      expect(payload).not.toContain(victim.email);
      await login(victim.email);
    });

    it('resets with the right code, once, and ends every session', async () => {
      const user = await signUp('resetter');
      const start = await http().post(api('/auth/forgot-password')).send({ email: user.email }).expect(200);
      const verified = await http().post(api('/auth/verify-forgot-otp')).send({ resetToken: start.body.data.resetToken, otp: mails.at(-1)!.otp }).expect(200);
      const body = { resetToken: verified.body.data.resetToken, newPassword: 'Brand-new-pass-1' };
      await http().post(api('/auth/reset-password')).send(body).expect(200);
      await http().post(api('/auth/reset-password')).send(body).expect(400);
      await as(user.token).get('/users/me').expect(401);
      await http().post(api('/auth/login')).send({ email: user.email, password }).expect(401);
      await login(user.email, 'Brand-new-pass-1');
    });

    it('stops guessing after five wrong codes, even if the sixth is right', async () => {
      const user = await signUp('guessed');
      const { body } = await http().post(api('/auth/forgot-password')).send({ email: user.email }).expect(200);
      const otp = mails.at(-1)!.otp!;
      const wrong = otp === '111111' ? '222222' : '111111';
      const guesses = await Promise.all(Array.from({ length: 5 }, () => http().post(api('/auth/verify-forgot-otp')).send({ resetToken: body.data.resetToken, otp: wrong })));
      expect(guesses.map((g) => g.status)).toEqual([400, 400, 400, 400, 400]);
      await http().post(api('/auth/verify-forgot-otp')).send({ resetToken: body.data.resetToken, otp }).expect(400);
    });

    it('answers the same for unknown emails', async () => {
      const { body } = await http().post(api('/auth/forgot-password')).send({ email: 'nobody@example.test' }).expect(200);
      expect(body.data.resetToken).toBeTruthy();
      await http().post(api('/auth/verify-forgot-otp')).send({ resetToken: body.data.resetToken, otp: '123456' }).expect(400);
    });
  });

  describe('sessions', () => {
    it('keeps the refresh token out of the response body and in an HttpOnly cookie', async () => {
      const user = await signUp('cookie');
      expect(JSON.stringify(user.res.body)).not.toContain('refreshToken');
      expect(String(user.res.headers['set-cookie'])).toMatch(/cs_refresh=.*HttpOnly/);
    });

    it('forgets the sign-in when the browser closes if asked to, also after a refresh', async () => {
      const user = await signUp('shared-computer');
      const refreshCookie = (res: request.Response) => String((res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('cs_refresh=')));
      expect(refreshCookie(user.res)).toContain('Expires=');
      const res = await http().post(api('/auth/login')).send({ email: user.email, password, remember: false }).expect(200);
      expect(refreshCookie(res)).not.toMatch(/Expires=|Max-Age=/i);
      const refreshed = await http().post(api('/auth/refresh')).set('Cookie', cookieOf(res)).expect(200);
      expect(refreshCookie(refreshed)).not.toMatch(/Expires=|Max-Age=/i);
    });

    it('logout ends the session on the server, for both tokens', async () => {
      const user = await signUp('leaver');
      await as(user.token).get('/users/me').expect(200);
      await http().post(api('/auth/logout')).set('Cookie', user.cookie).expect(200);
      await as(user.token).get('/users/me').expect(401);
      await http().post(api('/auth/refresh')).set('Cookie', user.cookie).expect(401);
    });

    it('rotates refresh tokens, tolerates two tabs, and ends the session on later reuse', async () => {
      const user = await signUp('rotator');
      const [a, b] = await Promise.all([1, 2].map(() => http().post(api('/auth/refresh')).set('Cookie', user.cookie)));
      expect([a.status, b.status]).toEqual([200, 200]);
      expect([cookieOf(a), cookieOf(b)].filter(Boolean)).toHaveLength(1);
      const next = cookieOf(a) || cookieOf(b);
      await users.updateOne({ email: user.email }, { $set: { 'sessions.$[].refreshedAt': new Date(Date.now() - 60000) } });
      await http().post(api('/auth/refresh')).set('Cookie', user.cookie).expect(401);
      const after = await users.findOne({ email: user.email });
      expect(after.sessions).toHaveLength(1); // the original sign-up session; the stolen one is gone
      await http().post(api('/auth/refresh')).set('Cookie', next).expect(401);
    });

    it('refuses refresh from an unknown origin', async () => {
      const user = await signUp('crosssite');
      await http().post(api('/auth/refresh')).set('Cookie', user.cookie).set('Origin', 'https://evil.example').expect(403);
      await http().post(api('/auth/refresh')).set('Cookie', user.cookie).set('Origin', 'http://localhost:3000').expect(200);
    });

    it('revokes one device and hides token hashes when listing them', async () => {
      const user = await signUp('devices');
      const other = await login(user.email);
      const { body } = await as(user.token).get('/auth/sessions').expect(200);
      expect(body.data.sessions.filter((s: any) => s.current)).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain('Hash');
      const otherSid = JSON.parse(Buffer.from(other.token.split('.')[1], 'base64url').toString()).sid;
      await as(user.token).delete(`/auth/sessions/${otherSid}`).expect(200);
      await as(other.token).get('/users/me').expect(401);
      await as(user.token).get('/users/me').expect(200);
    });

    it('changing the password keeps this device and signs out the others', async () => {
      const user = await signUp('changer');
      const other = await login(user.email);
      await as(user.token).post('/auth/change-password', { oldPassword: password, newPassword: 'Another-pass-22' }).expect(200);
      await as(user.token).get('/users/me').expect(200);
      await as(other.token).get('/users/me').expect(401);
    });
  });

  describe('account status and platform roles', () => {
    it.each([['deleted', { isDeleted: true }, 401], ['suspended', { status: 'suspended' }, 403]])(
      'a %s user cannot log in and loses existing access', async (name, change, status) => {
        const user = await signUp(name);
        await users.updateOne({ email: user.email }, change);
        await http().post(api('/auth/login')).send({ email: user.email, password }).expect(status);
        await as(user.token).get('/users/me').expect(401);
        await http().post(api('/auth/refresh')).set('Cookie', user.cookie).expect(401);
      });

    it('a normal user cannot promote themselves or read others', async () => {
      const user = await signUp('climber');
      const other = await signUp('neighbour');
      await as(user.token).patch(`/users/${user.id}`, { roles: ['admin'] }).expect(403);
      await as(user.token).get(`/users/${other.id}`).expect(403);
      await as(user.token).post('/scheduler/trigger-due-posts').expect(403);
      const { body } = await as(user.token).patch('/users/me', { name: 'New name', roles: ['admin'], status: 'pending', email: 'x@x.com' }).expect(200);
      expect(body.data).toMatchObject({ name: 'New name', roles: ['user'], status: 'active', email: user.email });
      expect(body.data.password).toBeUndefined();
    });

    it('admins manage users but only super admins manage admins', async () => {
      const admin = await signUp('admin', ['admin']);
      const boss = await signUp('boss', ['super_admin']);
      const user = await signUp('managed');
      await as(admin.token).patch(`/users/${user.id}`, { roles: ['admin'] }).expect(403);
      await as(admin.token).patch(`/users/${boss.id}`, { status: 'suspended' }).expect(403);
      await as(admin.token).patch(`/users/${admin.id}`, { status: 'suspended' }).expect(400);
      await as(boss.token).get('/users/get-all').expect(200);
      await as(admin.token).patch(`/users/${user.id}`, { status: 'suspended' }).expect(200);
      await as(user.token).get('/users/me').expect(401);
      const list = await as(admin.token).get('/users/get-all?search=managed&password=x').expect(200);
      expect(list.body.meta.total).toBe(1);
      expect(list.body.data[0].email).toBe(user.email);
      expect(await auditLogs.countDocuments({ action: 'USER_UPDATED', userId: admin.id })).toBe(1);
    });
  });

  describe('workspace roles', () => {
    let owner: any, viewer: any, editor: any, wsAdmin: any, outsider: any;
    let workspaceId: string;
    let accountId: Types.ObjectId;
    const join = async (member: any, role: string) => {
      await as(owner.token).post(`/workspaces/${workspaceId}/members`, { email: member.email, role }).expect(201);
      const { body } = await as(member.token).get('/workspaces/invites').expect(200);
      await as(member.token).post(`/workspaces/invites/${body.data[0]._id}/accept`).expect(200);
    };
    const draft = () => ({ workspaceId, baseContent: 'Hello', status: 'draft', targets: [{ accountId: accountId.toString(), platform: 'facebook' }] });

    beforeAll(async () => {
      [owner, viewer, editor, wsAdmin, outsider] = [await signUp('owner'), await signUp('viewer'), await signUp('editor'), await signUp('wsadmin'), await signUp('outsider')];
      const res = await as(owner.token).post('/workspaces', { name: 'Agency <b>client</b>' }).expect(201);
      workspaceId = res.body.data._id;
      accountId = new Types.ObjectId();
      await accounts.create({ _id: accountId, userId: owner.id, workspaceId: new Types.ObjectId(workspaceId), platform: 'facebook', platformAccountId: 'p1', accountName: 'Page', accessTokenEncrypted: 'x' });
      await join(viewer, 'viewer'); await join(editor, 'editor'); await join(wsAdmin, 'admin');
    }, 60000);

    it('escapes the workspace name in invitation emails', () => {
      const html = mails.find((m) => m.to === viewer.email && m.html)!.html!;
      expect(html).toContain('Agency &lt;b&gt;client&lt;/b&gt;');
    });

    it('a viewer reads but cannot write, publish, connect or manage', async () => {
      const post = (await as(owner.token).post('/posts', draft()).expect(201)).body.data;
      const v = as(viewer.token);
      await v.get(`/posts?workspaceId=${workspaceId}`).expect(200);
      await v.get(`/posts/${post._id}`).expect(200);
      await v.post('/posts', draft()).expect(403);
      await v.patch(`/posts/${post._id}`, { baseContent: 'x' }).expect(403);
      await v.delete(`/posts/${post._id}`).expect(403);
      await v.post(`/publishing/posts/${post._id}/publish-now`).expect(403);
      await v.post(`/publishing/posts/${post._id}/retry-target/${accountId}`).expect(403);
      await v.post('/ai/generate-caption', { workspaceId, topic: 'x' }).expect(403);
      await v.delete(`/social-accounts/${accountId}`).expect(403);
      await v.get(`/social-accounts/oauth/facebook/authorize?workspaceId=${workspaceId}`).expect(403);
      await v.patch(`/workspaces/${workspaceId}`, { name: 'Mine now' }).expect(403);
      expect((await posts.findById(post._id)).baseContent).toBe('Hello');
    });

    it('an editor writes content but does not manage accounts or members', async () => {
      const e = as(editor.token);
      const post = (await e.post('/posts', draft()).expect(201)).body.data;
      await e.patch(`/posts/${post._id}`, { baseContent: 'Edited' }).expect(200);
      await e.delete(`/social-accounts/${accountId}`).expect(403);
      await e.post(`/workspaces/${workspaceId}/members`, { email: 'z@z.com', role: 'viewer' }).expect(403);
    });

    it('an outsider sees nothing and never falls back to another workspace', async () => {
      const o = as(outsider.token);
      await o.get(`/posts?workspaceId=${workspaceId}`).expect(403);
      await o.get(`/social-accounts?workspaceId=${workspaceId}`).expect(403);
      await o.get(`/workspaces/${workspaceId}`).expect(404);
    });

    it('a workspace admin can invite and remove, but not touch the owner or create admins', async () => {
      const a = as(wsAdmin.token);
      await a.post(`/workspaces/${workspaceId}/members`, { email: 'new@example.test', role: 'admin' }).expect(403);
      await a.post(`/workspaces/${workspaceId}/members`, { email: 'new@example.test', role: 'owner' }).expect(400);
      await a.post(`/workspaces/${workspaceId}/members`, { email: editor.email, role: 'viewer' }).expect(409);
      await a.delete(`/workspaces/${workspaceId}/members/${owner.id}`).expect(403);
      await a.delete(`/workspaces/${workspaceId}/members/${editor.id}`).expect(200);
      await as(editor.token).get(`/posts?workspaceId=${workspaceId}`).expect(403);
      expect((await workspaces.findById(workspaceId)).members).toHaveLength(3);
    });

    it('someone can be invited before they register, and only that email can accept', async () => {
      await as(owner.token).post(`/workspaces/${workspaceId}/members`, { email: 'latecomer@example.test', role: 'editor' }).expect(201);
      const [invite] = (await as(owner.token).get(`/workspaces/${workspaceId}/invites`).expect(200)).body.data;
      await as(outsider.token).post(`/workspaces/invites/${invite._id}/accept`).expect(404);
      const late = await signUp('latecomer');
      await as(late.token).post(`/workspaces/invites/${invite._id}/accept`).expect(200);
      await as(late.token).get(`/posts?workspaceId=${workspaceId}`).expect(200);
      await as(late.token).post(`/workspaces/invites/${invite._id}/accept`).expect(404);
    });
  });

  it('WhatsApp webhooks need a valid Meta signature', async () => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const send = (signature?: string) => {
      const req = http().post(api('/whatsapp/webhook')).set('Content-Type', 'application/json');
      return (signature ? req.set('X-Hub-Signature-256', signature) : req).send(body);
    };
    await send().expect(401);
    await send(`sha256=${'0'.repeat(64)}`).expect(401);
    await send(`sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`).expect(200);
  });
});
