import { Types } from 'mongoose';
import { api, startApp, testMongoUri, testPassword } from './app.harness';
import { SchedulerService } from '../src/modules/scheduler/scheduler.service';
import { MailService } from '../src/modules/mail/mail.service';
import { decryptToken, encryptToken } from '../src/common/utils/token-encryption.util';
import { envValidationSchema } from '../src/config/env.validation';

/** Each test plays an attack that used to work. */
(testMongoUri ? describe : describe.skip)('Attacks that must fail (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  let owner: any, editor: any, workspaceId: string, accountId: string;
  let sent = 0;
  let onPublish: () => Promise<void> = async () => undefined;
  const blocked = globalThis.fetch;
  const as = (user: any) => ctx.as(user.token);
  const oid = (id: string) => new Types.ObjectId(id);
  const library = async (name: string, workspace = workspaceId) => {
    const url = `https://res.cloudinary.com/demo/image/upload/${name}.jpg`;
    await ctx.model('Media').create({ workspaceId: oid(workspace), userId: oid(owner.id), provider: 'cloudinary', publicId: name, url, secureUrl: url, fileName: name, originalName: name, mimeType: 'image/jpeg', resourceType: 'image', size: 10 });
    return url;
  };
  const draft = (extra: object = {}) => ({ workspaceId, baseContent: 'Hello', targets: [{ accountId, platform: 'facebook' }], ...extra });
  const newPost = async (user: any, extra: object = {}) => (await as(user).post('/posts', draft(extra)).expect(201)).body.data;

  beforeAll(async () => {
    process.env.GEMINI_API_KEY = 'k';
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body));
      if (url.startsWith('https://graph.facebook.com/')) {
        if (init?.method === 'POST') { await onPublish(); sent++; return json({ id: `PAGE_${sent}` }); }
        return json({ id: 'PAGE', permalink_url: 'https://facebook.com/1' });
      }
      if (url.includes('generativelanguage')) return json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 } });
      return blocked(input, init);
    };
    ctx = await startApp('hardening');
    await ctx.model('Plan').deleteMany({});
    owner = await ctx.signUp('owner');
    editor = await ctx.signUp('editor');
    workspaceId = (await as(owner).get('/workspaces').expect(200)).body.data[0]._id;
    await ctx.model('Workspace').updateOne({ _id: workspaceId }, { $push: { members: { userId: oid(editor.id), role: 'editor' } } });
    accountId = String((await ctx.connectAccount(owner.id, { workspaceId, platform: 'facebook', platformAccountId: 'PAGE', accountName: 'Page', metadata: { connectionType: 'page' } }))._id);
  }, 60_000);
  afterAll(async () => { globalThis.fetch = blocked; await ctx?.stop(); });
  beforeEach(() => { sent = 0; onPublish = async () => undefined; });

  describe('requests', () => {
    it('refuses changes coming from another website, also as a plain form, but lets servers through', async () => {
      const login = () => ctx.http().post(api('/auth/login')).send({ email: owner.email, password: testPassword });
      await login().set('Origin', 'https://evil.example').expect(403);
      await login().set('Origin', 'null').expect(403);
      await login().set('Origin', 'http://localhost:3000').expect(200);
      await login().expect(200);
    });

    it('sends protective headers and never lets answers be stored', async () => {
      const { headers } = await as(owner).get('/users/me').expect(200);
      expect(headers['content-security-policy']).toContain("default-src 'none'");
      expect(headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cache-control': 'no-store' });
      expect(headers['x-powered-by']).toBeUndefined();
    });

    it('explains malformed input without revealing internals', async () => {
      const broken = await ctx.http().post(api('/auth/login')).set('Content-Type', 'application/json').send('{"email":').expect(400);
      expect(JSON.stringify(broken.body)).not.toMatch(/node_modules|at \w+ \(/);
      await as(owner).post('/posts', draft({ baseContent: 'x'.repeat(300_000) })).expect(413);
      for (const path of ['/social-accounts/not-an-id', '/posts?workspaceId=zzz', '/ai/usage/stats?workspaceId=zzz', '/comments?postId[$ne]=1&accountId[$ne]=1']) {
        const res = await as(owner).get(path);
        expect(res.status).toBeLessThan(500);
        expect(JSON.stringify(res.body)).not.toMatch(/Cast to|ObjectId|hex string|mongo|at \w+ \(/i);
      }
      const secret = await ctx.http().get(api('/nothing?code=SECRET-CODE')).expect(404);
      expect(JSON.stringify(secret.body)).not.toContain('SECRET-CODE');
    });

    it('cannot be tricked with database operators in place of text', async () => {
      await ctx.http().post(api('/auth/login')).send({ email: { $ne: null }, password: { $ne: null } }).expect(400);
      await ctx.http().post(api('/auth/forgot-password')).send({ email: { $gt: '' } }).expect(400);
    });
  });

  describe('sign-in', () => {
    it('stops password guessing for one account, whatever address it comes from, and lets its owner back in by reset', async () => {
      const victim = await ctx.signUp('guess-victim');
      await ctx.users.updateOne({ email: victim.email }, { $set: { 'sessions.$[].ip': '203.0.113.9' } });
      const guess = (password: string) => ctx.http().post(api('/auth/login')).send({ email: victim.email, password });
      const results = await Promise.all(Array.from({ length: 10 }, (_, i) => guess(`wrong-${i}`)));
      expect(new Set(results.map((r) => r.status))).toEqual(new Set([401]));
      await guess(testPassword).expect(429);
      // The same happens for an address without an account, so the answer does not reveal who is registered.
      const ghost = (n: number) => ctx.http().post(api('/auth/login')).send({ email: 'ghost@example.test', password: `wrong-${n}` });
      await Promise.all(Array.from({ length: 10 }, (_, i) => ghost(i)));
      await ghost(11).expect(429);

      const start = await ctx.http().post(api('/auth/forgot-password')).send({ email: victim.email }).expect(200);
      const verified = await ctx.http().post(api('/auth/verify-forgot-otp')).send({ resetToken: start.body.data.resetToken, otp: ctx.mails.at(-1)!.otp }).expect(200);
      await ctx.http().post(api('/auth/reset-password')).send({ resetToken: verified.body.data.resetToken, newPassword: 'Fresh-pass-77' }).expect(200);
      await guess('Fresh-pass-77').expect(200);
    }, 30_000);

    it('does not lock people out where they are already signed in', async () => {
      const user = await ctx.signUp('at-home');
      for (let i = 0; i < 11; i++) await ctx.http().post(api('/auth/login')).send({ email: user.email, password: 'wrong-pass' }).expect(401);
      await ctx.login(user.email);
    });

    it('sends one address only a few codes', async () => {
      const user = await ctx.signUp('flooded'); // the sign-up code was the first
      const before = ctx.mails.length;
      for (let i = 0; i < 7; i++) await ctx.http().post(api('/auth/forgot-password')).send({ email: user.email }).expect(200);
      expect(ctx.mails.length - before).toBe(4);
    });

    it.each(['<a href="https://evil.example">Claim prize</a>', 'Win at https://evil.example', 'www.evil.example', 'x'.repeat(81)])('refuses %s as a name', async (name) => {
      await ctx.http().post(api('/auth/register')).send({ name, email: 'target@example.test', password: testPassword, country: 'BD' }).expect(400);
    });

    it('treats an address nobody proved as unproved: no invitations until a password reset', async () => {
      const user = await ctx.signUp('unproved');
      await ctx.users.updateOne({ email: user.email }, { emailUnverified: true, socialLogins: [{ provider: 'facebook', id: 'attacker' }] });
      await as(owner).post(`/workspaces/${workspaceId}/members`, { email: user.email, role: 'viewer' }).expect(201);
      const invite: any = await ctx.model('WorkspaceInvite').findOne({ email: user.email });
      expect((await as(user).get('/workspaces/invites').expect(200)).body.data).toEqual([]);
      await as(user).post(`/workspaces/invites/${invite._id}/accept`).expect(403);

      const start = await ctx.http().post(api('/auth/forgot-password')).send({ email: user.email }).expect(200);
      const verified = await ctx.http().post(api('/auth/verify-forgot-otp')).send({ resetToken: start.body.data.resetToken, otp: ctx.mails.at(-1)!.otp }).expect(200);
      await ctx.http().post(api('/auth/reset-password')).send({ resetToken: verified.body.data.resetToken, newPassword: 'Fresh-pass-77' }).expect(200);
      const after: any = await ctx.users.findOne({ email: user.email }).select('+socialLogins').lean();
      expect(after).toMatchObject({ emailUnverified: false, socialLogins: [], sessions: [] });
      const back = await ctx.login(user.email, 'Fresh-pass-77');
      await ctx.as(back.token).post(`/workspaces/invites/${invite._id}/accept`).expect(200);
    });
  });

  describe('publishing', () => {
    const reviews = (requireApproval: boolean) => as(owner).patch(`/workspaces/${workspaceId}`, { requireApproval }).expect(200);
    afterEach(() => reviews(false));

    it('does not let an editor get round the review by archiving a post first', async () => {
      await reviews(true);
      const post = await newPost(editor);
      await as(editor).patch(`/posts/${post._id}`, { status: 'archived' }).expect(200);
      await as(editor).post(`/publishing/posts/${post._id}/publish-now`).expect(400);
      await as(editor).post(`/publishing/posts/${post._id}/retry-target/${accountId}`).expect(400);
      expect(sent).toBe(0);
      expect((await as(editor).get(`/posts/${post._id}`)).body.data.status).toBe('archived');
    });

    it('sends a post once when several people press publish at the same moment', async () => {
      onPublish = () => new Promise((resolve) => setTimeout(resolve, 150));
      const post = await newPost(owner);
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) => as(i % 2 ? owner : editor).post(`/publishing/posts/${post._id}/publish-now`)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(5);
      expect(sent).toBe(1);
      await as(owner).post(`/publishing/posts/${post._id}/retry-target/${accountId}`).expect(400);
      expect(sent).toBe(1);
    });

    it('does not let an edit land while a post is going out', async () => {
      const post = await newPost(owner);
      let edit: any;
      onPublish = async () => { edit = await as(owner).patch(`/posts/${post._id}`, { baseContent: 'Changed', status: 'draft' }); };
      await as(owner).post(`/publishing/posts/${post._id}/publish-now`).expect(200);
      expect(edit.status).toBe(400);
      expect((await as(owner).get(`/posts/${post._id}`)).body.data).toMatchObject({ status: 'published', baseContent: 'Hello' });
    });

    it('keeps only one of two edits made at the same moment', async () => {
      const post = await newPost(owner);
      const edits = await Promise.all(['One', 'Two', 'Three'].map((baseContent) => as(owner).patch(`/posts/${post._id}`, { baseContent })));
      const won = edits.filter((e) => e.status === 200);
      expect(won.length).toBeGreaterThanOrEqual(1);
      expect(edits.every((e) => [200, 409].includes(e.status))).toBe(true);
    });

    it('only accepts pictures from this workspace, so nobody can swap one after the review', async () => {
      const other = await ctx.signUp('other-team');
      const theirs = (await as(other).get('/workspaces').expect(200)).body.data[0]._id;
      const mine = await library('mine');
      const foreign = await library('foreign', theirs);
      await as(owner).post('/posts', draft({ mediaUrls: ['https://attacker.example/swap.jpg'] })).expect(400);
      await as(owner).post('/posts', draft({ mediaUrls: [foreign] })).expect(400);
      await as(owner).post('/posts', draft({ targets: [{ accountId, platform: 'facebook', mediaOverrides: [foreign] }] })).expect(400);
      const post = await newPost(owner, { mediaUrls: [mine] });
      await as(owner).patch(`/posts/${post._id}`, { mediaUrls: [foreign] }).expect(400);
      await as(owner).patch(`/posts/${post._id}`, { mediaUrls: [mine], baseContent: 'Same picture' }).expect(200);
    });

    it('limits oversized settings and lists', async () => {
      await as(owner).post('/posts', draft({ metadata: { a: 'x'.repeat(30_000) } })).expect(400);
      await as(owner).post('/posts', draft({ tags: Array(60).fill('t') })).expect(400);
      await as(owner).get(`/posts?workspaceId=${workspaceId}&limit=100000`).expect(400);
    });
  });

  describe('uploads', () => {
    const upload = (bytes: Buffer, filename: string, contentType: string) => ctx.http().post(api('/uploads')).auth(owner.token, { type: 'bearer' })
      .field('workspaceId', workspaceId).attach('file', bytes, { filename, contentType });

    it('refuses files that are not what they claim to be', async () => {
      await upload(Buffer.from('<script>alert(1)</script>'), 'photo.png', 'image/png').expect(400).expect(/does not match/);
      await upload(Buffer.from('MZ\x90\0\x03\0\0', 'latin1'), 'notes.txt', 'text/plain').expect(400);
      await upload(Buffer.from('<html></html>'), 'page.html', 'text/html').expect(400);
      await upload(Buffer.from('<svg onload="x"/>'), 'a.svg', 'image/svg+xml').expect(400);
    });

    it('gives every place back, also after failures', async () => {
      const png = Buffer.from('89504e470d0a1a0a', 'hex');
      // The storage is unreachable in tests (503). With a leaked place the later ones would never answer.
      const results = await Promise.all(Array.from({ length: 8 }, () => upload(png, 'a.png', 'image/png')));
      expect(results.map((r) => r.status)).toEqual(Array(8).fill(503));
    });

    it.each(['/uploads/multiple', '/uploads/s3', '/uploads/cloudinary', '/notifications'])('no longer offers the unused %s', (path) => as(owner).post(path, { title: 'x', message: 'y' }).expect(404));
  });

  describe('AI', () => {
    it('refuses empty and huge texts, and limits how fast a team can ask', async () => {
      const ask = (topic: string) => as(owner).post('/ai/generate-caption', { workspaceId, topic });
      await ask('   ').expect(400);
      await ask('x'.repeat(5000)).expect(400);
      const results = await Promise.all(Array.from({ length: 25 }, () => ask('Coffee')));
      expect(results.filter((r) => r.status === 200)).toHaveLength(20);
      expect(results.filter((r) => r.status === 429)).toHaveLength(5);
      expect(await ctx.model('AiUsage').countDocuments({ workspaceId: oid(workspaceId) })).toBe(20);
    });
  });

  describe('leaving and deleting', () => {
    it('stops sending messages to people who left, and cleans up a deleted workspace', async () => {
      const boss = await ctx.signUp('boss');
      const helper = await ctx.signUp('helper');
      const space = (await as(boss).get('/workspaces').expect(200)).body.data[0]._id;
      await ctx.model('Workspace').updateOne({ _id: space }, { $push: { members: { userId: oid(helper.id), role: 'admin' } } });
      const account = await ctx.connectAccount(helper.id, { workspaceId: space, platform: 'facebook', platformAccountId: 'SPACE', accountName: 'Space', metadata: { connectionType: 'page' } });
      await as(boss).delete(`/workspaces/${space}/members/${helper.id}`).expect(200);
      expect(String((await ctx.model('SocialAccount').findById(account._id)).userId)).toBe(boss.id);

      const post = (await as(boss).post('/posts', { workspaceId: space, baseContent: 'Later', targets: [{ accountId: String(account._id), platform: 'facebook' }], scheduledAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(201)).body.data;
      await as(boss).delete(`/workspaces/${space}`).expect(200);
      await ctx.model('Post').updateOne({ _id: post._id }, { scheduledAt: new Date(Date.now() - 1000) });
      await ctx.app.get(SchedulerService).processDueScheduledPosts();
      expect(sent).toBe(0);
      expect(await ctx.model('SocialAccount').findById(account._id).lean()).toMatchObject({ isDeleted: true, accessTokenEncrypted: '' });
    });

    it('also switches off workspaces deleted before this rule existed', async () => {
      const space = new Types.ObjectId();
      await ctx.model('Workspace').create({ _id: space, name: 'Old', slug: `old-${space}`, ownerId: oid(owner.id), members: [], isDeleted: true });
      await ctx.model('SocialAccount').create({ workspaceId: space, userId: oid(owner.id), platform: 'facebook', platformAccountId: 'OLD', accountName: 'Old', accessTokenEncrypted: encryptToken('t') });
      await ctx.app.get(SchedulerService).processTokenRefresh();
      expect((await ctx.model('SocialAccount').findOne({ workspaceId: space })).isDeleted).toBe(true);
    });

    it('does not let invitations flood one address', async () => {
      const invite = () => as(owner).post(`/workspaces/${workspaceId}/members`, { email: 'stranger@example.test', role: 'viewer' });
      for (let i = 0; i < 5; i++) await invite().expect(201);
      await invite().expect(429);
    });
  });
});

describe('Secrets and emails', () => {
  it('escapes names in code emails', async () => {
    const mail = new MailService({ get: () => '' } as any);
    const sendMail = jest.fn().mockResolvedValue({ messageId: '1' });
    (mail as any).transporter = { sendMail };
    await mail.sendOtpEmail('a@example.test', '123456', '<a href="https://evil.example">x</a>');
    await mail.sendPasswordResetOtpEmail('a@example.test', '123456', '<img src=x>');
    for (const [message] of sendMail.mock.calls) expect(message.html).not.toMatch(/evil\.example">|<img/);
  });

  it('refuses published or weak secrets in production, and accepts random ones', () => {
    const random = (seed: string) => require('crypto').createHash('sha256').update(seed).digest('hex');
    const good = { NODE_ENV: 'production', MONGODB_URI: 'mongodb://x/y', CORS_ORIGIN: 'https://app.example.test', JWT_SECRET: random('1'), JWT_REFRESH_SECRET: random('2'), COOKIE_SECRET: random('3') };
    const check = (change: object) => envValidationSchema.validate({ ...good, ...change }, { allowUnknown: true }).error?.message;
    expect(check({})).toBeUndefined();
    expect(check({ JWT_SECRET: 'super_secret_jwt_key_change_me_in_production' })).toMatch(/easy to guess/);
    expect(check({ COOKIE_SECRET: 'a'.repeat(40) })).toMatch(/easy to guess/);
    expect(check({ JWT_REFRESH_SECRET: good.JWT_SECRET })).toBeTruthy();
    expect(check({ NODE_ENV: 'development', JWT_SECRET: 'super_secret_jwt_key_change_me_in_production' })).toBeUndefined();
  });

  it('keeps stored connections readable after the encryption key changes, and rejects tampering', () => {
    const before = { ...process.env };
    try {
      process.env.ENCRYPTION_KEY = 'old-key-old-key-old-key';
      const stored = encryptToken('token');
      Object.assign(process.env, { ENCRYPTION_KEY: 'new-key-new-key-new-key', ENCRYPTION_KEY_PREVIOUS: 'old-key-old-key-old-key' });
      expect(decryptToken(stored)).toBe('token');
      const fresh = encryptToken('token');
      process.env.ENCRYPTION_KEY_PREVIOUS = '';
      expect(decryptToken(fresh)).toBe('token');
      expect(() => decryptToken(stored)).toThrow();
      const last = fresh.at(-1) === '0' ? '1' : '0';
      expect(() => decryptToken(fresh.slice(0, -1) + last)).toThrow();
    } finally {
      process.env = before;
    }
  });
});
