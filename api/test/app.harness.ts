import { VersioningType, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { Model } from 'mongoose';
import { applyHttpSecurity } from '../src/common/http-security';

/** Must point at a disposable MongoDB. Suites that need it are skipped when it is not set. */
export const testMongoUri = process.env.NOTIFICATIONS_TEST_MONGODB_URI;
export const testPassword = 'Correct-horse-1';
export const testAppSecret = 'test-app-secret';

// Set before AppModule loads, so no real credential from .env is ever used.
Object.assign(process.env, {
  NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:3000', FRONTEND_URL: 'http://localhost:3000', META_APP_SECRET: testAppSecret,
  JWT_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), JWT_EXPIRES_IN: '15m', COOKIE_SECRET: 'c'.repeat(20),
  REDIS_REST_URL: '', REDIS_REST_TOKEN: '', NODE_MAILER_EMAIL: '', NODE_MAILER_PASSWORD: '',
  STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: 'whsec_test', GEMINI_API_KEY: '', OPENAI_API_KEY: '',
});

/** Tests never reach another service. A suite that needs one replaces `fetch` itself. */
const realFetch = globalThis.fetch;
const isLocal = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url);
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!isLocal(url)) throw new Error(`Blocked request to ${new URL(url).host} during tests`);
  return realFetch(input, init);
};

export const api = (path: string) => `/api/v1${path}`;

/** Boots the whole AppModule on its own database. Only email, rate limits and the given providers are replaced. */
export async function startApp(name: string, overrides: Array<[any, any]> = []) {
  const dbName = `cs_${name}_test_${Date.now()}`;
  const target = new URL(testMongoUri!);
  target.pathname = `/${dbName}`;
  process.env.MONGODB_URI = target.toString();
  const { AppModule } = require('../src/app.module') as typeof import('../src/app.module.js');
  const { MailService } = require('../src/modules/mail/mail.service') as typeof import('../src/modules/mail/mail.service.js');

  Logger.overrideLogger(false);
  const mails: Array<{ to: string; otp?: string; html?: string }> = [];
  const mail = {
    sendOtpEmail: async (to: string, otp: string) => { mails.push({ to, otp }); return true; },
    sendPasswordResetOtpEmail: async (to: string, otp: string) => { mails.push({ to, otp }); return true; },
    sendEmail: async (m: any) => { mails.push(m); return true; },
  };
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService).useValue(mail)
    .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }) });
  for (const [token, value] of overrides) builder = builder.overrideProvider(token).useValue(value);
  const app = (await builder.compile()).createNestApplication<NestExpressApplication>({ rawBody: true });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.setGlobalPrefix('api', { exclude: ['/', 'docs', 'health'] });
  applyHttpSecurity(app, { origins: ['http://localhost:3000'], cookieSecret: 'x' });
  await app.init();

  const model = (modelName: string) => app.get<Model<any>>(getModelToken(modelName));
  const users = model('User');
  if (users.db.name !== dbName) throw new Error('Refusing to test against another database.');
  await users.init();

  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('cs_refresh='))?.split(';')[0] || '';
  const login = async (email: string, pass = testPassword) => {
    const res = await http().post(api('/auth/login')).send({ email, password: pass }).expect(200);
    return { token: res.body.data.accessToken as string, cookie: cookieOf(res), id: res.body.data.user.id as string, res };
  };
  const signUp = async (userName: string, roles?: string[]) => {
    const email = `${userName}@example.test`;
    const reg = await http().post(api('/auth/register')).send({ name: userName, email, password: testPassword, country: 'BD' }).expect(201);
    const otp = mails.filter((m) => m.to === email && m.otp).at(-1)!.otp!;
    await http().post(api('/auth/verify-otp')).send({ verificationToken: reg.body.data.verificationToken, otp }).expect(200);
    if (roles) await users.updateOne({ email }, { roles });
    return { email, ...(await login(email)) };
  };
  const as = (token: string) => ({
    get: (p: string) => http().get(api(p)).auth(token, { type: 'bearer' }),
    post: (p: string, body?: object) => http().post(api(p)).auth(token, { type: 'bearer' }).send(body),
    put: (p: string, body?: object) => http().put(api(p)).auth(token, { type: 'bearer' }).send(body),
    patch: (p: string, body?: object) => http().patch(api(p)).auth(token, { type: 'bearer' }).send(body),
    delete: (p: string) => http().delete(api(p)).auth(token, { type: 'bearer' }),
  });
  const stop = async () => {
    if (users.db.name === dbName) await users.db.dropDatabase();
    await app.close();
  };
  /** What a finished platform login does: stores an account whose ownership was already proved. */
  const connectAccount = (userId: string, dto: { workspaceId: string; platform: string; platformAccountId: string; accountName: string; metadata?: object }) => {
    const { SocialAccountsService } = require('../src/modules/social-accounts/social-accounts.service') as typeof import('../src/modules/social-accounts/social-accounts.service.js');
    return app.get(SocialAccountsService).connect(userId, { accessToken: 'secret-token', ...dto } as any);
  };
  return { app, model, users, mails, http, login, signUp, as, cookieOf, connectAccount, stop };
}
