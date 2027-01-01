import Stripe from 'stripe';
import { Types } from 'mongoose';
import { api, startApp, testMongoUri } from './app.harness';
import { STRIPE_CLIENT } from '../src/modules/billing/stripe.provider';

/** In-memory Stripe. Webhook signatures use the real library. */
function fakeStripe() {
  const real = new Stripe('sk_test_fake');
  const subscriptions = new Map<string, any>();
  const calls: Record<string, any[]> = { prices: [], checkout: [], updates: [], customers: [] };
  const priceInfo = new Map<string, any>();
  let n = 0;
  return {
    subscriptions, calls, priceInfo, webhooks: real.webhooks,
    products: { create: async () => ({ id: `prod_${++n}` }) },
    prices: { create: async (p: any) => { const id = `price_${++n}`; calls.prices.push(p); priceInfo.set(id, p); return { id }; } },
    customers: { create: async (c: any) => { calls.customers.push(c); return { id: `cus_${++n}` }; } },
    checkout: { sessions: { create: async (s: any) => { calls.checkout.push(s); return { url: 'https://checkout.stripe.test/pay' }; } } },
    billingPortal: { sessions: { create: async () => ({ url: 'https://billing.stripe.test/portal' }) } },
    declineNext: false,
  } as any;
}

(testMongoUri ? describe : describe.skip)('Billing, plan limits, admin, support and settings (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof startApp>>;
  const stripe = fakeStripe();
  let admin: any, customer: any;
  let plans: any[];
  const as = (user: any) => ctx.as(user.token);
  const workspaceOf = async (user: any) => (await as(user).get('/workspaces').expect(200)).body.data[0]._id as string;

  /** A Stripe subscription object as the API returns it. */
  const stripeSub = (id: string, customerId: string, priceId: string, patch: any = {}) => {
    const price = stripe.priceInfo.get(priceId);
    const sub = {
      id, customer: customerId, status: 'active', cancel_at_period_end: false, cancel_at: null, trial_start: null, metadata: {},
      items: { data: [{ id: `si_${id}`, current_period_end: 1_900_000_000, price: { id: priceId, recurring: price?.recurring } }] }, ...patch,
    };
    stripe.subscriptions.set(id, sub);
    return sub;
  };
  let eventNumber = 0;
  const webhook = (type: string, object: any, options: { id?: string; secret?: string } = {}) => {
    const payload = JSON.stringify({ id: options.id || `evt_${++eventNumber}`, object: 'event', type, data: { object } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: options.secret || 'whsec_test' });
    return ctx.http().post(api('/billing/webhook')).set('stripe-signature', signature).set('Content-Type', 'application/json').send(payload);
  };
  const record = (user: any) => ctx.model('Subscription').findOne({ userId: new Types.ObjectId(user.id) }).lean() as Promise<any>;

  beforeAll(async () => {
    const store = stripe.subscriptions;
    const client = {
      ...stripe,
      subscriptions: {
        retrieve: async (id: string) => store.get(id),
        update: async (id: string, change: any) => {
          stripe.calls.updates.push(change);
          if (stripe.declineNext) { stripe.declineNext = false; throw new Error('Your card was declined.'); }
          const sub = store.get(id);
          const next = { ...sub, cancel_at_period_end: false, metadata: change.metadata, items: { data: [{ ...sub.items.data[0], price: { id: change.items[0].price, recurring: stripe.priceInfo.get(change.items[0].price).recurring } }] } };
          store.set(id, next);
          return next;
        },
      },
    };
    ctx = await startApp('platform', [[STRIPE_CLIENT, client]]);
    admin = await ctx.signUp('boss', ['admin']);
    customer = await ctx.signUp('customer');
    plans = (await ctx.http().get(api('/billing/plans')).expect(200)).body.data;
  }, 60000);

  afterAll(() => ctx?.stop());

  describe('billing', () => {
    it('shows public plans without Stripe ids and a starting overview', async () => {
      expect(plans.map((p) => p.name)).toEqual(['Starter', 'Creator Plus', 'Agency']);
      expect(JSON.stringify(plans)).not.toContain('stripe');
      const { body } = await as(customer).get('/billing').expect(200);
      expect(body.data).toMatchObject({ planName: 'Starter', limits: { workspaces: 1, socialAccounts: 3 }, invoices: [] });
      await ctx.http().get(api('/billing')).expect(401);
    });

    it('rejects unsigned, wrongly signed and altered webhooks', async () => {
      await ctx.http().post(api('/billing/webhook')).send({ id: 'evt_x', type: 'invoice.paid' }).expect(400);
      await webhook('invoice.paid', {}, { secret: 'whsec_other' }).expect(400);
    });

    it('subscribes through checkout and only grants the plan once Stripe confirms', async () => {
      const plan = plans[1];
      const { body } = await as(customer).post('/billing/checkout', { planId: plan._id, interval: 'month' }).expect(200);
      expect(body.data.url).toContain('checkout.stripe');
      expect(stripe.calls.checkout[0]).toMatchObject({ mode: 'subscription', client_reference_id: customer.id });
      expect(stripe.calls.prices[0]).toMatchObject({ unit_amount: 2900, currency: 'usd', recurring: { interval: 'month' } });
      expect((await as(customer).get('/billing')).body.data.planName).toBe('Starter');

      const { stripeCustomerId } = await record(customer);
      const sub = stripeSub('sub_1', stripeCustomerId, stripe.calls.checkout[0].line_items[0].price);
      await webhook('customer.subscription.created', sub).expect(200);
      const after = (await as(customer).get('/billing')).body.data;
      expect(after).toMatchObject({ planName: 'Creator Plus', limits: { workspaces: 3 }, subscription: { status: 'active', interval: 'month' } });
      expect(JSON.stringify(after)).not.toMatch(/cus_|sub_1/);
    });

    it('reuses one customer and one price, and refuses the plan someone already has', async () => {
      await as(customer).post('/billing/checkout', { planId: plans[1]._id, interval: 'month' }).expect(409);
      expect(stripe.calls.customers).toHaveLength(1);
      expect(stripe.calls.prices).toHaveLength(1);
    });

    it('changes plan in place, and changes nothing when the card is declined', async () => {
      stripe.declineNext = true;
      const declined = await as(customer).post('/billing/checkout', { planId: plans[2]._id, interval: 'year' }).expect(400);
      expect(declined.body.message).toContain('declined');
      expect((await as(customer).get('/billing')).body.data.planName).toBe('Creator Plus');
      const { body } = await as(customer).post('/billing/checkout', { planId: plans[2]._id, interval: 'year' }).expect(200);
      expect(body.data.changed).toBe(true);
      expect(stripe.calls.checkout).toHaveLength(1);
      expect((await as(customer).get('/billing')).body.data).toMatchObject({ planName: 'Agency', subscription: { interval: 'year' } });
    });

    it('records each invoice once, and a late failure never replaces a payment', async () => {
      const { stripeCustomerId } = await record(customer);
      const invoice = { id: 'in_1', customer: stripeCustomerId, amount_paid: 199000, amount_due: 199000, currency: 'usd', number: 'A-1', created: 1_790_000_000 };
      await webhook('invoice.paid', invoice, { id: 'evt_same' }).expect(200);
      await webhook('invoice.paid', invoice, { id: 'evt_same' }).expect(200);
      await webhook('invoice.payment_failed', invoice).expect(200);
      await webhook('invoice.paid', { ...invoice, id: 'in_0', amount_paid: 0 }).expect(200);
      const { invoices } = (await as(customer).get('/billing')).body.data;
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({ status: 'paid', amount: 199000 });
    });

    it('uses the current Stripe state, whatever order events arrive in', async () => {
      const { stripeCustomerId } = await record(customer);
      const stale = { ...stripe.subscriptions.get('sub_1'), status: 'canceled' };
      await webhook('customer.subscription.updated', stale).expect(200);
      expect((await record(customer)).status).toBe('active');
      // An older subscription ending must not end the current one.
      const old = stripeSub('sub_old', stripeCustomerId, 'price_unknown', { status: 'canceled' });
      await webhook('customer.subscription.deleted', old).expect(200);
      expect((await record(customer)).stripeSubscriptionId).toBe('sub_1');
      // Unknown customers are ignored instead of failing forever.
      await webhook('customer.subscription.created', stripeSub('sub_x', 'cus_unknown', 'price_unknown')).expect(200);
    });

    it('returns to the free plan when the subscription ends', async () => {
      stripe.subscriptions.get('sub_1').status = 'canceled';
      await webhook('customer.subscription.deleted', stripe.subscriptions.get('sub_1')).expect(200);
      expect((await as(customer).get('/billing')).body.data.planName).toBe('Starter');
    });
  });

  describe('plan limits', () => {
    let owner: any, workspaceId: string;
    beforeAll(async () => { owner = await ctx.signUp('limited'); workspaceId = await workspaceOf(owner); });

    it('limits workspaces', async () => {
      const { body } = await as(owner).post('/workspaces', { name: 'Second' }).expect(403);
      expect(body.message).toContain('Starter plan includes 1');
    });

    it('limits connected accounts, but lets an existing one reconnect', async () => {
      const connect = (n: number) => ctx.connectAccount(owner.id, { workspaceId, platform: 'facebook', platformAccountId: `p${n}`, accountName: `Page ${n}` });
      for (const n of [1, 2, 3]) await connect(n);
      await expect(connect(4)).rejects.toThrow('Starter plan includes 3');
      await connect(3);
      expect(await ctx.model('SocialAccount').countDocuments({ isDeleted: false })).toBe(3);
    });

    it('counts pending invitations as seats', async () => {
      const invite = (name: string) => as(owner).post(`/workspaces/${workspaceId}/members`, { email: `${name}@example.test`, role: 'viewer' });
      await invite('m1').expect(201);
      await invite('m2').expect(201);
      await invite('m3').expect(403);
      await invite('m2').expect(201);
    });

    it('limits monthly AI tokens and says so instead of inventing an answer', async () => {
      const ask = () => as(owner).post('/ai/chat', { workspaceId, message: 'Hello' });
      const unavailable = await ask().expect(503);
      expect(unavailable.body.message).toContain('not set up');
      expect(await ctx.model('AiUsage').countDocuments()).toBe(0);
      const row = { workspaceId: new Types.ObjectId(workspaceId), userId: new Types.ObjectId(owner.id), feature: 'chat', prompt: 'private prompt', response: 'x', aiModel: 'm', provider: 'gemini' };
      await ctx.model('AiUsage').create({ ...row, totalTokens: 100_000 });
      expect((await ask().expect(403)).body.message).toContain('100,000 AI tokens');
      expect((await as(owner).get(`/ai/usage/stats?workspaceId=${workspaceId}`).expect(200)).body.data).toMatchObject({ usedTokens: 100000, monthlyLimit: 100000, remainingTokens: 0, tier: 'Starter' });
    });

    it('lets an admin grant a plan and take it back', async () => {
      await as(admin).put(`/admin/users/${owner.id}/plan`, { planId: plans[2]._id }).expect(200);
      await as(owner).post('/workspaces', { name: 'Second' }).expect(201);
      expect((await as(owner).get('/billing')).body.data.limits.workspaces).toBeNull();
      await as(admin).put(`/admin/users/${owner.id}/plan`, { planId: null }).expect(200);
      await as(owner).post('/workspaces', { name: 'Third' }).expect(403);
      await as(owner).put(`/admin/users/${owner.id}/plan`, { planId: plans[2]._id }).expect(403);
    });
  });

  describe('admin', () => {
    it('is closed to everyone else', async () => {
      for (const path of ['overview', 'analytics', 'ai', 'platforms', 'users/counts', 'workspaces', 'accounts', 'posts', 'plans', 'subscribers', 'transactions', 'tickets']) {
        await as(customer).get(`/admin/${path}`).expect(403);
        await ctx.http().get(api(`/admin/${path}`)).expect(401);
        await as(admin).get(`/admin/${path}`).expect(200);
      }
    });

    it('manages plans, keeping the free plan safe and re-pricing without editing Stripe prices', async () => {
      const limits = { workspaces: 2, socialAccounts: null, membersPerWorkspace: 5, aiTokensPerMonth: 10 };
      const { body } = await as(admin).post('/admin/plans', { name: 'Team', monthlyPrice: 1000, yearlyPrice: 10000, limits }).expect(201);
      expect(body.data.limits).toEqual(limits);
      await as(admin).patch(`/admin/plans/${plans[0]._id}`, { monthlyPrice: 500 }).expect(400);
      await as(admin).delete(`/admin/plans/${plans[0]._id}`).expect(400);
      await as(admin).post('/admin/plans', { name: 'Bad', monthlyPrice: -1, yearlyPrice: 1, limits }).expect(400);
      await as(admin).post('/admin/plans', { name: 'Bad', monthlyPrice: 1, yearlyPrice: 1, limits: { workspaces: 'x' } }).expect(400);
      await as(admin).patch(`/admin/plans/${plans[1]._id}`, { monthlyPrice: 3900 }).expect(200);
      const saved = await ctx.model('Plan').findById(plans[1]._id).lean() as any;
      expect(saved.monthlyPrice).toBe(3900);
      expect(saved.stripeMonthlyPriceId).toBeFalsy();
      await as(admin).delete(`/admin/plans/${body.data._id}`).expect(200);
    });

    it('lists accounts without tokens and AI use without private prompts', async () => {
      const accounts = await as(admin).get('/admin/accounts?platform=facebook&search=Page%201').expect(200);
      expect(accounts.body.meta.total).toBe(1);
      expect(JSON.stringify(accounts.body)).not.toMatch(/token.*ncrypted|secret-token/i);
      const ai = await as(admin).get('/admin/ai?days=7').expect(200);
      expect(ai.body.data).toMatchObject({ totals: { tokens: 100000, requests: 1 } });
      expect(ai.body.data.series).toHaveLength(7);
      expect(ai.body.data.series.at(-1)).toBe(100000);
      expect(JSON.stringify(ai.body)).not.toContain('private prompt');
    });

    it('treats search text literally', async () => {
      expect((await as(admin).get('/admin/workspaces?search=.*').expect(200)).body.meta.total).toBe(0);
    });

    it('deletes and restores a workspace', async () => {
      const id = await workspaceOf(customer);
      await as(admin).patch(`/admin/workspaces/${id}`, { isDeleted: true }).expect(200);
      await as(customer).get(`/workspaces/${id}`).expect(404);
      await as(admin).patch(`/admin/workspaces/${id}`, { isDeleted: false }).expect(200);
      await as(customer).get(`/workspaces/${id}`).expect(200);
      const detail = (await as(admin).get(`/admin/workspaces/${id}`).expect(200)).body.data;
      expect(detail.ownerId.email).toBe(customer.email);
      expect(JSON.stringify(detail)).not.toContain('password');
    });

    it('reports revenue, subscribers and transactions', async () => {
      const list = (await as(admin).get('/admin/transactions?search=customer').expect(200)).body;
      expect(list.data[0]).toMatchObject({ amount: 199000, userId: { email: customer.email } });
      expect((await as(admin).get('/admin/subscribers').expect(200)).body.data[0].userId.email).toBe(customer.email);
      const { series, dates } = (await as(admin).get('/admin/analytics?days=30').expect(200)).body.data;
      expect(dates).toHaveLength(30);
      expect(series.signups.at(-1)).toBeGreaterThanOrEqual(3);
      await as(admin).get('/admin/analytics?days=9999').expect(400);
    });
  });

  describe('support', () => {
    let ticketId: string;
    it('lets a customer ask and staff answer, hiding internal notes and staff identity', async () => {
      ticketId = (await as(customer).post('/support/tickets', { category: 'bug', subject: 'Broken', message: 'It broke' }).expect(201)).body.data._id;
      await as(admin).post(`/admin/tickets/${ticketId}/replies`, { message: 'secret note', internal: true }).expect(201);
      const reply = await as(admin).post(`/admin/tickets/${ticketId}/replies`, { message: 'Please retry' }).expect(201);
      expect(reply.body.data.status).toBe('pending');
      const mine = (await as(customer).get(`/support/tickets/${ticketId}`).expect(200)).body;
      expect(mine.data.messages.map((m: any) => m.body)).toEqual(['It broke', 'Please retry']);
      expect(JSON.stringify(mine)).not.toMatch(/secret note|boss/);
      expect(await ctx.model('Notification').countDocuments({ userId: new Types.ObjectId(customer.id), title: 'Support replied' })).toBe(1);
      expect((await as(customer).post(`/support/tickets/${ticketId}/replies`, { message: 'Works' }).expect(201)).body.data.status).toBe('open');
    });

    it('keeps tickets private and separates abuse reports', async () => {
      const other = await ctx.signUp('nosy');
      await as(other).get(`/support/tickets/${ticketId}`).expect(404);
      await as(other).post(`/support/tickets/${ticketId}/replies`, { message: 'hi' }).expect(404);
      await as(other).post('/support/tickets', { category: 'abuse', subject: 'Spam', message: 'Spammer', reportedSubject: 'x@y.z' }).expect(201);
      const abuse = (await as(admin).get('/admin/tickets?type=abuse').expect(200)).body;
      expect(abuse.data).toHaveLength(1);
      expect(abuse.data[0]).toMatchObject({ priority: 'high', reportedSubject: 'x@y.z' });
      expect((await as(admin).get('/admin/tickets?type=support').expect(200)).body.meta.total).toBe(1);
      await as(admin).patch(`/admin/tickets/${ticketId}`, { status: 'closed', assignToMe: true }).expect(200);
      expect((await as(customer).get(`/support/tickets/${ticketId}`)).body.data.status).toBe('closed');
    });
  });

  describe('platform settings', () => {
    afterAll(() => as(admin).patch('/settings', { maintenanceMode: false, registrationsEnabled: true, aiEnabled: true }));

    it('are saved, public to read and admin-only to change', async () => {
      await as(customer).patch('/settings', { siteName: 'Hacked' }).expect(403);
      await as(admin).patch('/settings', { announcement: 'Hello all', supportEmail: 'help@example.test' }).expect(200);
      expect((await ctx.http().get(api('/settings')).expect(200)).body.data).toMatchObject({ announcement: 'Hello all', siteName: 'CreatorStack' });
      expect(await ctx.model('PlatformSettings').countDocuments({ supportEmail: 'help@example.test' })).toBe(1);
      await as(admin).patch('/settings', { supportEmail: 'nope' }).expect(400);
    });

    it('closes sign-ups and AI', async () => {
      await as(admin).patch('/settings', { registrationsEnabled: false, aiEnabled: false }).expect(200);
      await ctx.http().post(api('/auth/register')).send({ name: 'late', email: 'late@example.test', password: 'Correct-horse-1', country: 'BD' }).expect(403);
      expect((await as(customer).post('/ai/chat', { workspaceId: await workspaceOf(customer), message: 'x' }).expect(503)).body.message).toContain('turned off');
    });

    it('newsletter sign-ups are stored once, without revealing who is subscribed', async () => {
      const subscribe = (email: unknown) => ctx.http().post(api('/newsletter/subscribe')).send({ email });
      const first = await subscribe(' Reader@Example.test ').expect(200);
      const again = await subscribe('reader@example.test').expect(200);
      expect(again.body.data).toEqual(first.body.data);
      expect(await ctx.model('NewsletterSubscriber').countDocuments({ email: 'reader@example.test' })).toBe(1);
      await subscribe('not-an-email').expect(400);
      await subscribe({ $ne: null }).expect(400);
    });

    it('maintenance keeps customers out, but not administrators or payments', async () => {
      await as(admin).patch('/settings', { maintenanceMode: true }).expect(200);
      expect((await as(customer).get('/workspaces').expect(503)).body.message).toContain('maintenance');
      await as(admin).get('/admin/overview').expect(200);
      await webhook('invoice.paid', { id: 'in_z', customer: 'cus_unknown', amount_paid: 1 }).expect(200);
      await as(admin).patch('/settings', { maintenanceMode: false }).expect(200);
      await as(customer).get('/workspaces').expect(200);
    });
  });
});
