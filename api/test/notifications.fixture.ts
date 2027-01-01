import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parseEnv } from 'node:util';
import { createHmac, randomBytes } from 'crypto';
import { Test } from '@nestjs/testing';
import { INestApplication, Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { createConnection, Schema, Types } from 'mongoose';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy';
import { Notification, NotificationSchema } from '../src/modules/notifications/schemas/notification.schema';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { NotificationsController } from '../src/modules/notifications/notifications.controller';
import { NotificationEventsService } from '../src/modules/notifications/notification-events.service';
import { User, UserSchema } from '../src/modules/users/schemas/user.schema';
import { Workspace, WorkspaceSchema } from '../src/modules/workspaces/schemas/workspace.schema';
import { Post, PostSchema } from '../src/modules/posts/schemas/post.schema';
import { PostsService } from '../src/modules/posts/posts.service';
import { PostsController } from '../src/modules/posts/posts.controller';
import { FacebookPostInsightsService } from '../src/modules/posts/facebook-post-insights.service';
import { PublishingService } from '../src/modules/publishing/publishing.service';
import { SocialAccount, SocialAccountSchema } from '../src/modules/social-accounts/schemas/social-account.schema';
import { SocialAccountsService } from '../src/modules/social-accounts/social-accounts.service';
import { SocialAccountsController } from '../src/modules/social-accounts/social-accounts.controller';
import { Conversation, ConversationSchema } from '../src/modules/inbox/schemas/conversation.schema';
import { Message, MessageSchema } from '../src/modules/inbox/schemas/message.schema';
import { Media, MediaSchema } from '../src/modules/uploads/schemas/media.schema';
import { InboxService } from '../src/modules/inbox/inbox.service';
import { InboxController } from '../src/modules/inbox/inbox.controller';
import { FacebookWebhookService } from '../src/modules/inbox/facebook-webhook.service';
import { FacebookWebhookController } from '../src/modules/inbox/facebook-webhook.controller';
import { WhatsAppClient } from '../src/modules/whatsapp/whatsapp.client';
import { FacebookClient } from '../src/providers/social/facebook/facebook.client';
import { SocialProviderFactory } from '../src/providers/social/social-provider.factory';
import { AuditLogService } from '../src/modules/audit-log/audit-log.service';
import { EntitlementsService } from '../src/modules/billing/entitlements.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { MailService } from '../src/modules/mail/mail.service';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { MongoSanitizeMiddleware } from '../src/common/middleware/mongo-sanitize.middleware';
import { encryptToken } from '../src/common/utils/token-encryption.util';

/** Real HTTP, JWT, services, schemas and MongoDB. Only outbound Meta/mail calls are substitutes. */
export async function createNotificationFixture() {
  Logger.overrideLogger(false);
  let env: Record<string, string | undefined> = {};
  try { env = parseEnv(readFileSync(resolve(__dirname, '../.env'), 'utf8')); } catch { /* CI supplies the URI. */ }
  const uri = process.env.NOTIFICATIONS_TEST_MONGODB_URI || env.MONGODB_URI;
  if (!uri) throw new Error('Set NOTIFICATIONS_TEST_MONGODB_URI to run real MongoDB integration tests.');
  const dbName = `cs_notif_test_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const connection = createConnection(uri, { dbName, autoIndex: true, serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000 });
  try { await connection.asPromise(); } catch {
    await connection.close().catch(() => undefined);
    throw new Error('Test MongoDB connection failed. Connection details omitted.');
  }
  const definitions: Array<[string, Schema]> = [
    [Notification.name, NotificationSchema], [User.name, UserSchema], [Workspace.name, WorkspaceSchema],
    [Post.name, PostSchema], [SocialAccount.name, SocialAccountSchema],
    [Conversation.name, ConversationSchema], [Message.name, MessageSchema],
    [Media.name, MediaSchema],
  ];
  const models = Object.fromEntries(definitions.map(([name, schema]) => [name, connection.model(name, schema)]));
  const assertTestDatabase = () => {
    if (connection.name !== dbName || !/^cs_notif_test_\d+_[a-f0-9]{8}$/.test(connection.name)) {
      throw new Error('Refusing cleanup outside this run\'s generated test database.');
    }
  };
  const secret = randomBytes(32).toString('hex');
  const appSecret = randomBytes(32).toString('hex');
  const jwt = new JwtService({ secret });
  const mail = { sendEmail: jest.fn().mockResolvedValue(undefined) };
  const externalProvider = { publishPost: jest.fn().mockResolvedValue({ success: true, platformPostId: '123_456', platformPostUrl: 'https://www.facebook.com/123/posts/456' }) };
  let app: INestApplication;
  try {
    await Promise.all(Object.values(models).map(model => model.init()));
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [NotificationsController, FacebookWebhookController, InboxController, PostsController, SocialAccountsController],
      providers: [
        ...Object.entries(models).map(([name, model]) => ({ provide: getModelToken(name), useValue: model })),
        // Plan limits have their own suite (platform.e2e); here every workspace is unlimited.
        { provide: SettingsService, useValue: { getSettings: jest.fn().mockResolvedValue({ maintenanceMode: false }) } },
        { provide: AuditLogService, useValue: { log: jest.fn().mockResolvedValue(undefined) } },
        { provide: EntitlementsService, useValue: { assertCanAddAccount: jest.fn().mockResolvedValue(undefined) } },
        NotificationsService, NotificationEventsService, FacebookWebhookService, InboxService, SocialAccountsService,
        PostsService, PublishingService, FacebookPostInsightsService, JwtStrategy,
        { provide: ConfigService, useValue: new ConfigService({ jwt: { secret }, social: { meta: { appSecret, webhookVerifyToken: 'test-verify-token' } } }) },
        { provide: MailService, useValue: mail },
        { provide: WhatsAppClient, useValue: {} },
        { provide: FacebookClient, useValue: { getMessengerUserProfile: async () => ({ name: 'Test visitor' }), sendMessengerAction: async () => undefined } },
        { provide: SocialProviderFactory, useValue: { hasProvider: () => true, getProvider: () => externalProvider } },
      ],
    }).compile();
    app = module.createNestApplication({ rawBody: true, logger: false });
    app.enableCors({ origin: true, credentials: true });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.use(new MongoSanitizeMiddleware().use);
    await app.init();
  } catch (error) {
    assertTestDatabase();
    try { await connection.dropDatabase(); } finally { await connection.close(); }
    throw error;
  }

  const ownerId = new Types.ObjectId();
  const otherId = new Types.ObjectId();
  const workspaceId = new Types.ObjectId();
  const accountId = new Types.ObjectId();
  const sid = 'test-session';
  const token = jwt.sign({ sub: ownerId.toString(), sid, email: 'notifications@example.invalid' }, { expiresIn: '1h' });
  const otherToken = jwt.sign({ sub: otherId.toString(), sid }, { expiresIn: '1h' });
  const expiredToken = jwt.sign({ sub: ownerId.toString(), sid }, { expiresIn: -1 });
  return {
    app, connection, models, ownerId, otherId, workspaceId, accountId, token, otherToken, expiredToken, mail, externalProvider,
    service: app.get(NotificationsService) as NotificationsService,
    shortLivedToken: (seconds: number) => jwt.sign({ sub: ownerId.toString(), sid }, { expiresIn: seconds }),
    sign: (body: string) => `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`,
    async reset() {
      assertTestDatabase();
      await Promise.all(Object.values(models).map(model => model.deleteMany({})));
      mail.sendEmail.mockClear();
      externalProvider.publishPost.mockReset().mockResolvedValue({ success: true, platformPostId: '123_456', platformPostUrl: 'https://www.facebook.com/123/posts/456' });
      await models.User.create([
        { _id: ownerId, name: 'Notification tester', email: 'notifications@example.invalid', password: 'unused-test-password', sessions: [{ sessionId: sid }] },
        { _id: otherId, name: 'Other tester', email: 'other@example.invalid', password: 'unused-test-password', sessions: [{ sessionId: sid }] },
      ]);
      await models.Workspace.create({ _id: workspaceId, ownerId, name: 'Notification tests', slug: 'notification-tests' });
      await models.SocialAccount.create({ _id: accountId, userId: ownerId, workspaceId, platform: 'facebook', platformAccountId: '123', accountName: 'Test Page', accessTokenEncrypted: encryptToken('test-token'), metadata: { connectionType: 'page', webhooksSubscribed: true } });
      await models.Post.create({ userId: ownerId, workspaceId, baseContent: 'Notification integration post', status: 'published', targets: [{ accountId, platform: 'facebook', externalPostId: '123_456', status: 'published' }] });
    },
    async close() {
      await app.close();
      assertTestDatabase();
      try { await connection.dropDatabase(); } finally { await connection.close(); }
    },
  };
}

export type NotificationFixture = Awaited<ReturnType<typeof createNotificationFixture>>;
