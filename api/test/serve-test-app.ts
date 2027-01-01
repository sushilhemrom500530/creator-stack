/**
 * Runs the real API on a throwaway database with sample customers, for the full-stack browser tests:
 *   NOTIFICATIONS_TEST_MONGODB_URI=... npx ts-node -T test/serve-test-app.ts
 * Accounts: boss@example.test (super admin) and customer@example.test, password "Correct-horse-1".
 */
import { Types } from 'mongoose';
import { encryptToken } from '../src/common/utils/token-encryption.util';
import { startApp, testMongoUri, testPassword } from './app.harness';

const comment = (id: string, message: string, extra: object = {}) => ({ id, message, from: { id: `u-${id}`, name: 'Lee Chen' }, created_time: new Date(Date.now() - 3_600_000).toISOString(), like_count: 2, ...extra });
const comments = [comment('C1', 'Is this still available?'), comment('C2', 'Cheap watches at spam.example', { from: undefined })] as any[];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Stands in for Meta's Graph API: WhatsApp numbers, templates and files, and Facebook comments. */
function graph(path: string, method: string, body: any): [unknown, number?] {
  const [id, edge] = path.split('?')[0].split('/');
  if (edge === 'phone_numbers') return [{ data: [{ id: '222', verified_name: 'Acme Support', display_phone_number: '+1 555-010-0002' }] }];
  if (edge === 'subscribed_apps') return [{ success: true }];
  if (edge === 'message_templates') return [{ data: [
    { name: 'order_ready', status: 'APPROVED', category: 'UTILITY', language: 'en_US', components: [{ type: 'BODY', text: 'Hi {{1}}, your order {{2}} is ready to collect.' }, { type: 'FOOTER', text: 'Acme Shop' }] },
    { name: 'photo_promo', status: 'APPROVED', category: 'MARKETING', language: 'en_US', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Sale' }] },
  ] }];
  if (edge === 'messages') return [{ contacts: [{ wa_id: body.to }], messages: [{ id: `wamid.${Date.now()}` }], success: true, message_id: `mid.${Date.now()}` }];
  if (edge === 'conversations') return [{ data: [] }];
  if (id === 'media1') return [{ url: 'https://lookaside.fbsbx.com/file', mime_type: 'image/png', file_size: PNG.length }];
  if (id === 'FBPOST') return [{ data: comments }];
  const found = comments.find((c) => c.id === id);
  if (found && edge === 'comments') { found.comments = { data: [comment('R1', body.message, { from: { id: 'p1', name: 'Acme Page' } })] }; return [{ id: 'R1' }]; }
  if (found && method === 'DELETE') { comments.splice(comments.indexOf(found), 1); return [{ success: true }]; }
  if (found) { found.is_hidden = body.is_hidden; return [{ success: true }]; }
  return [{ error: { code: 100, message: 'Unknown object' } }, 400];
}

/** Stands in for X, Pinterest and Meta; every other outside address stays blocked. */
const blocked = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url === 'https://api.x.com/2/tweets') return reply({ data: { id: '1001' } }, 201);
  if (url.startsWith('https://api.pinterest.com/v5/boards')) return reply({ items: [{ id: 'b1', name: 'Summer ideas' }, { id: 'b2', name: 'Recipes' }] });
  if (url === 'https://api.pinterest.com/v5/pins') return JSON.parse(String(init?.body)).board_id === 'b1' ? reply({ id: '2002' }, 201) : reply({ message: 'Board not found.' }, 404);
  if (url.startsWith('https://oauth2.googleapis.com/token')) return reply({ access_token: 'g' });
  if (url.startsWith('https://openidconnect.googleapis.com/')) return reply({ sub: '77', email: 'gina@example.test', email_verified: true, name: 'Gina Google' });
  if (url === 'https://lookaside.fbsbx.com/file') return new Response(PNG);
  if (url.startsWith('https://graph.facebook.com/v21.0/')) return reply(...graph(url.slice(33), init?.method || 'GET', init?.body ? JSON.parse(String(init.body)) : {}));
  return blocked(input, init);
};

Object.assign(process.env, {
  TWITTER_CLIENT_ID: 'test', TWITTER_CLIENT_SECRET: 'test', PINTEREST_APP_ID: 'test', PINTEREST_APP_SECRET: 'test',
  FRONTEND_URL: 'http://localhost:3100', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gs', GOOGLE_CALLBACK_URL: 'http://localhost:3100/api/v1/auth/google/callback',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'test', META_GRAPH_VERSION: 'v21.0', LINKEDIN_CLIENT_ID: '', TIKTOK_CLIENT_KEY: '',
});

async function main() {
  if (!testMongoUri) throw new Error('Set NOTIFICATIONS_TEST_MONGODB_URI to a disposable MongoDB.');
  const ctx = await startApp('fullstack');
  const boss = await ctx.signUp('boss', ['super_admin']);
  const customer = await ctx.signUp('customer');
  await ctx.signUp('nadia');
  const as = ctx.as(customer.token);
  const workspaceId = (await as.get('/workspaces')).body.data[0]._id;
  const workspace = new Types.ObjectId(workspaceId), userId = new Types.ObjectId(customer.id);

  const account = await ctx.connectAccount(customer.id, { workspaceId, platform: 'facebook', platformAccountId: 'p1', accountName: 'Acme Page' });
  await ctx.model('SocialAccount').insertMany([['x', 'Acme on X'], ['pinterest', 'Acme Pins']].map(([platform, accountName]) => ({ workspaceId: workspace, userId, platform, accountName, platformAccountId: platform, accessTokenEncrypted: encryptToken('secret-token') })));
  const inbox = async (platform: string, platformAccountId: string, accountName: string, person: object, hoursAgo: number, messages: object[], metadata: object) => {
    const at = new Date(Date.now() - hoursAgo * 3_600_000);
    const base = { workspaceId: workspace, platform };
    const { _id: socialAccountId } = await ctx.model('SocialAccount').create({ ...base, userId, accountName, username: accountName.toLowerCase().replace(/ /g, ''), platformAccountId, accessTokenEncrypted: encryptToken('secret-token'), metadata: { webhooksSubscribed: true, ...metadata } });
    const { _id: conversationId, participantId } = await ctx.model('Conversation').create({ ...base, socialAccountId, lastMessageText: 'Is my order ready?', lastMessageAt: at, lastInboundAt: at, unreadCount: 1, ...person });
    await ctx.model('Message').insertMany(messages.map((m, i) => ({ ...base, socialAccountId, conversationId, direction: 'inbound', senderId: participantId, recipientId: platformAccountId, platformMessageId: `${platform}-${i}`, sentAt: new Date(at.getTime() - (messages.length - i) * 60_000), ...m })));
  };
  await inbox('whatsapp', '111', 'Acme Shop', { participantId: '15550109999', participantName: 'Jo Park' }, 30,
    [{ text: 'This one', attachments: [{ type: 'image', mediaId: 'media1', mimeType: 'image/png' }] }, { text: 'Is my order ready?' }], { businessAccountId: '999' });
  await inbox('instagram', 'IG1', 'Acme Gram', { participantId: 'IGSID1', participantName: '@maria' }, 1, [{ text: '', unsent: true }, { text: 'Is my order ready?' }], { facebookPageId: 'p1' });

  // The photo that the composer test "uploads": posts may only use files from the workspace's library.
  const photo = 'https://res.cloudinary.com/demo/image/upload/a.jpg';
  await ctx.model('Media').create({ workspaceId: workspace, userId, publicId: 'a', url: photo, secureUrl: photo, fileName: 'a.jpg', originalName: 'a.png', mimeType: 'image/jpeg', size: 1000 });

  const day = (n: number) => new Date(Date.now() - n * 86_400_000);
  const target = (status: string, errorMessage?: string, at?: Date) => ({ accountId: new Types.ObjectId(account._id), platform: 'facebook', status, errorMessage, publishedAt: at, ...(at ? { externalPostId: 'FBPOST' } : {}) });
  await ctx.model('Post').insertMany([
    ...Array.from({ length: 24 }, (_, i) => ({ workspaceId: workspace, userId, baseContent: `Weekly tip number ${i + 1}`, status: 'published', publishedAt: day(i % 12), createdAt: day(i % 12), targets: [target('published', undefined, day(i % 12))] })),
    { workspaceId: workspace, userId, baseContent: 'Summer sale starts today', status: 'failed', targets: [target('failed', 'The Page token has expired. Reconnect the account.')] },
  ]);
  await ctx.model('Post').updateMany({ workspaceId: workspace, status: 'published' }, [{ $set: { targets: { $map: { input: '$targets', as: 't', in: { $mergeObjects: ['$$t', { engagement: { $cond: [{ $eq: [{ $mod: [{ $dayOfMonth: '$publishedAt' }, 7] }, 0] }, 60, 20] } }] } } } } }], { updatePipeline: true, timestamps: false } as never);
  await ctx.model('Post').create({ workspaceId: workspace, userId, baseContent: 'Autumn preview', status: 'scheduled', scheduledAt: day(-3), targets: [target('pending')] });
  const midnight = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  await ctx.model('AnalyticsSnapshot').insertMany(Array.from({ length: 20 }, (_, i) => ({ workspaceId: workspace, accountId: account._id, platform: 'facebook', date: new Date(midnight - (i + 1) * 86_400_000), followers: 1200 - i * 9, views: i === 6 ? null : 300 + ((i * 37) % 160), engagements: 20 + ((i * 13) % 25) })));

  // A team where editors need approval.
  const agency = await ctx.signUp('agency');
  const writer = await ctx.signUp('writer');
  const team = (await ctx.as(agency.token).get('/workspaces')).body.data[0]._id;
  await ctx.model('Workspace').updateOne({ _id: team }, { $set: { name: 'Bright Agency', settings: { requireApproval: true } }, $push: { members: { userId: new Types.ObjectId(writer.id), role: 'editor' } } });
  await ctx.connectAccount(agency.id, { workspaceId: team, platform: 'facebook', platformAccountId: 'p2', accountName: 'Agency Page', metadata: { connectionType: 'page' } });

  await ctx.model('AiUsage').insertMany(Array.from({ length: 10 }, (_, i) => ({ workspaceId: workspace, userId, feature: i % 2 ? 'caption' : 'chat', prompt: 'private prompt', response: 'x', totalTokens: 500 + i * 90, aiModel: 'gemini-helium', provider: 'gemini', createdAt: day(i) })));
  await ctx.model('Transaction').create({ userId, stripeInvoiceId: 'in_1', number: 'A-1', description: 'Creator Plus', amount: 2900, currency: 'usd', status: 'paid', issuedAt: day(2) });
  await as.post('/support/tickets', { category: 'bug', subject: 'Calendar looks empty', message: 'I cannot see my posts.' });
  await as.post('/support/tickets', { category: 'abuse', subject: 'Spam workspace', message: 'They keep inviting me.', reportedSubject: 'spam@example.test' });

  const port = Number(process.env.TEST_API_PORT || 8099);
  const server = await ctx.app.listen(port, '127.0.0.1');
  server.keepAliveTimeout = 65_000;
  console.log(`Test API ready on http://127.0.0.1:${port} (${boss.email} / ${testPassword})`);
  const stop = () => void ctx.stop().finally(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error) => { console.error(error); process.exit(1); });
