import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type Stripe from 'stripe';
import { Plan, PlanDocument } from './schemas/plan.schema';
import { BillingInterval, ENTITLED_STATUSES, Subscription, SubscriptionDocument } from './schemas/subscription.schema';
import { BillingEvent, BillingEventDocument, Transaction, TransactionDocument } from './schemas/transaction.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { CheckoutDto, CreatePlanDto, UpdatePlanDto } from './dto';
import { STRIPE_CLIENT } from './stripe.provider';
import type { StripeClient } from './stripe.provider';
import { DEFAULT_PLANS } from './default-plans';
import { EntitlementsService } from './entitlements.service';
import { AuditLogService } from '../audit-log/audit-log.service';

const EVENT_RETENTION_MS = 60 * 24 * 60 * 60 * 1000;
const PUBLIC_PLAN_FIELDS = 'name description monthlyPrice yearlyPrice currency trialDays features limits isDefault isPopular sortOrder';
const idOf = (value: string | { id: string } | null | undefined) => (typeof value === 'string' ? value : value?.id);

@Injectable()
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @InjectModel(Plan.name) private readonly plans: Model<PlanDocument>,
    @InjectModel(Subscription.name) private readonly subscriptions: Model<SubscriptionDocument>,
    @InjectModel(Transaction.name) private readonly transactions: Model<TransactionDocument>,
    @InjectModel(BillingEvent.name) private readonly events: Model<BillingEventDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @Inject(STRIPE_CLIENT) private readonly stripe: StripeClient | null,
    private readonly config: ConfigService,
    private readonly entitlements: EntitlementsService,
    private readonly auditLog: AuditLogService,
  ) {}

  async onModuleInit() {
    try {
      if (await this.plans.exists({})) return;
      await this.plans.insertMany(DEFAULT_PLANS);
      this.logger.log('Created the default subscription plans.');
    } catch (error: any) {
      // Another instance may have created them first.
      this.logger.warn(`Default plans were not created: ${error.message}`);
    }
  }

  private client(): StripeClient {
    if (!this.stripe) throw new ServiceUnavailableException('Payments are not available yet. Please contact support.');
    return this.stripe;
  }

  private returnUrl(result?: string) {
    return `${this.config.get<string>('app.frontendUrl')}/user/billing${result ? `?checkout=${result}` : ''}`;
  }

  // ───────────────────────────── Customers ─────────────────────────────

  listPublicPlans() {
    return this.plans.find({ isActive: true }).select(PUBLIC_PLAN_FIELDS).sort({ sortOrder: 1, monthlyPrice: 1 }).lean();
  }

  async overview(userId: string) {
    const id = new Types.ObjectId(userId);
    const [subscription, entitlement, usage, invoices] = await Promise.all([
      this.subscriptions.findOne({ userId: id }).select('-stripeCustomerId -stripeSubscriptionId').lean(),
      this.entitlements.forUser(userId),
      this.entitlements.usage(userId),
      this.transactions.find({ userId: id }).sort({ issuedAt: -1 }).limit(24).lean(),
    ]);
    return { subscription, planName: entitlement.planName, limits: entitlement.limits, usage, invoices, paymentsEnabled: !!this.stripe };
  }

  private async payablePlan(planId: string, interval: BillingInterval): Promise<PlanDocument> {
    const plan = await this.plans.findOne({ _id: planId, isActive: true });
    if (!plan) throw new NotFoundException('This plan is no longer available.');
    if (plan.monthlyPrice === 0) throw new BadRequestException('This plan is free. Cancel your subscription to move to it.');
    if (interval === 'year' && !plan.yearlyPrice) throw new BadRequestException('This plan is only sold monthly.');
    return plan;
  }

  /** Creates the Stripe product and price the first time a plan is sold at its current price. */
  private async priceFor(plan: PlanDocument, interval: BillingInterval): Promise<string> {
    const field = interval === 'year' ? 'stripeYearlyPriceId' : 'stripeMonthlyPriceId';
    if (plan[field]) return plan[field];
    const stripe = this.client();
    const amount = interval === 'year' ? plan.yearlyPrice : plan.monthlyPrice;
    if (!plan.stripeProductId) {
      const product = await stripe.products.create({ name: plan.name, metadata: { planId: String(plan._id) } }, { idempotencyKey: `product-${plan._id}` });
      plan.stripeProductId = product.id;
    }
    const price = await stripe.prices.create(
      { product: plan.stripeProductId, unit_amount: amount, currency: plan.currency, recurring: { interval } },
      { idempotencyKey: `price-${plan._id}-${interval}-${plan.currency}-${amount}` },
    );
    plan[field] = price.id;
    await this.plans.updateOne({ _id: plan._id }, { $set: { stripeProductId: plan.stripeProductId, [field]: price.id } });
    return price.id;
  }

  private async customerFor(userId: string): Promise<SubscriptionDocument> {
    const id = new Types.ObjectId(userId);
    const record = await this.subscriptions.findOneAndUpdate(
      { userId: id }, { $setOnInsert: { userId: id, status: 'none' } }, { upsert: true, returnDocument: 'after' },
    );
    if (record.stripeCustomerId) return record;
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found.');
    const customer = await this.client().customers.create(
      { email: user.email, name: user.name, metadata: { userId } }, { idempotencyKey: `customer-${userId}` },
    );
    record.stripeCustomerId = customer.id;
    await this.subscriptions.updateOne({ _id: record._id }, { $set: { stripeCustomerId: customer.id } });
    return record;
  }

  /** Starts a new subscription in Stripe Checkout, or switches the existing one to another plan. */
  async checkout(userId: string, dto: CheckoutDto) {
    const stripe = this.client();
    const plan = await this.payablePlan(dto.planId, dto.interval);
    const record = await this.customerFor(userId);
    const price = await this.priceFor(plan, dto.interval);
    const metadata = { userId, planId: String(plan._id) };

    if (record.source === 'stripe' && record.stripeSubscriptionId && ENTITLED_STATUSES.includes(record.status)) {
      if (String(record.planId) === String(plan._id) && record.interval === dto.interval && !record.cancelAtPeriodEnd) {
        throw new ConflictException('You are already on this plan.');
      }
      const current = await stripe.subscriptions.retrieve(record.stripeSubscriptionId);
      const updated = await stripe.subscriptions.update(current.id, {
        items: [{ id: current.items.data[0].id, price }],
        cancel_at_period_end: false,
        proration_behavior: 'always_invoice',
        // If the card is declined nothing changes, and the customer sees why.
        payment_behavior: 'error_if_incomplete',
        metadata,
      }).catch((error) => { throw new BadRequestException(error.message || 'The plan could not be changed.'); });
      await this.applySubscription(updated);
      this.audit(userId, 'PLAN_CHANGED', plan.name);
      return { changed: true, message: `You are now on ${plan.name}.` };
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: record.stripeCustomerId,
      client_reference_id: userId,
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      subscription_data: { metadata, ...(plan.trialDays && !record.trialUsed ? { trial_period_days: plan.trialDays } : {}) },
      success_url: this.returnUrl('success'),
      cancel_url: this.returnUrl('cancelled'),
    });
    return { changed: false, url: session.url };
  }

  /** Stripe's own page for cards, invoices and cancelling. */
  async portal(userId: string) {
    const record = await this.subscriptions.findOne({ userId: new Types.ObjectId(userId) });
    if (!record?.stripeCustomerId) throw new BadRequestException('You do not have any billing details yet.');
    const session = await this.client().billingPortal.sessions.create({ customer: record.stripeCustomerId, return_url: this.returnUrl() });
    return { url: session.url };
  }

  // ───────────────────────────── Webhooks ─────────────────────────────

  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new ServiceUnavailableException('STRIPE_WEBHOOK_SECRET is not configured.');
    let event: Stripe.Event;
    try {
      event = this.client().webhooks.constructEvent(rawBody ?? '', signature ?? '', secret);
    } catch {
      throw new BadRequestException('Invalid webhook signature.');
    }

    if (await this.events.exists({ eventId: event.id })) return { received: true };
    await this.processEvent(event);
    // Recorded only after success: a failure returns an error and Stripe sends the event again.
    await this.events.updateOne(
      { eventId: event.id }, { $setOnInsert: { type: event.type, expiresAt: new Date(Date.now() + EVENT_RETENTION_MS) } }, { upsert: true },
    );
    return { received: true };
  }

  private async processEvent(event: Stripe.Event) {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        // Events can arrive out of order, so the current state is read from Stripe instead of the payload.
        return this.applySubscription(await this.client().subscriptions.retrieve(event.data.object.id));
      case 'invoice.paid':
        return this.recordInvoice(event.data.object, 'paid');
      case 'invoice.payment_failed':
        return this.recordInvoice(event.data.object, 'failed');
    }
  }

  private async applySubscription(subscription: Stripe.Subscription) {
    const customerId = idOf(subscription.customer);
    const record = await this.subscriptions.findOne({ stripeCustomerId: customerId });
    if (!record) {
      this.logger.warn(`Ignored subscription ${subscription.id}: its customer is not from this application.`);
      return;
    }
    const entitled = ENTITLED_STATUSES.includes(subscription.status);
    // An old subscription ending must not overwrite the one that replaced it, or a plan granted by an admin.
    const isCurrent = record.stripeSubscriptionId === subscription.id;
    if (!isCurrent && !entitled) return;
    if (record.source === 'manual' && !entitled) return;

    const item = subscription.items.data[0];
    const priceId = item?.price?.id;
    const plan = await this.plans.findOne({ $or: [{ stripeMonthlyPriceId: priceId }, { stripeYearlyPriceId: priceId }] }).select('_id').lean();
    const planId = plan?._id || subscription.metadata?.planId;
    await this.subscriptions.updateOne({ _id: record._id }, {
      $set: {
        source: 'stripe',
        status: subscription.status,
        stripeSubscriptionId: subscription.id,
        planId: planId ? new Types.ObjectId(String(planId)) : null,
        interval: item?.price?.recurring?.interval === 'year' ? 'year' : 'month',
        currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
        // The billing portal may schedule the end with `cancel_at` instead of the flag.
        cancelAtPeriodEnd: subscription.cancel_at_period_end || !!subscription.cancel_at,
        ...(subscription.trial_start ? { trialUsed: true } : {}),
      },
    });
  }

  private async recordInvoice(invoice: Stripe.Invoice, status: 'paid' | 'failed') {
    const amount = status === 'paid' ? invoice.amount_paid : invoice.amount_due;
    if (!invoice.id || !amount) return; // Trials produce zero-amount invoices.
    const record = await this.subscriptions.findOne({ stripeCustomerId: idOf(invoice.customer) });
    if (!record) return;
    await this.transactions.updateOne(
      // A late "failed" event never overwrites a payment that went through.
      { stripeInvoiceId: invoice.id, ...(status === 'failed' ? { status: { $ne: 'paid' } } : {}) },
      {
        $set: {
          userId: record.userId, amount, currency: invoice.currency, status, number: invoice.number || undefined,
          description: invoice.lines?.data?.[0]?.description || undefined, invoiceUrl: invoice.hosted_invoice_url || undefined,
          issuedAt: new Date(invoice.created * 1000),
        },
      },
      { upsert: true },
    ).catch((error) => { if (error.code !== 11000) throw error; });
  }

  // ───────────────────────────── Administration ─────────────────────────────

  listPlans() {
    return this.plans.find().sort({ sortOrder: 1, monthlyPrice: 1 }).lean();
  }

  async createPlan(adminId: string, dto: CreatePlanDto) {
    const plan = await this.plans.create(dto);
    this.audit(adminId, 'PLAN_CREATED', plan.name);
    return plan;
  }

  async updatePlan(adminId: string, planId: string, dto: UpdatePlanDto) {
    const plan = await this.plans.findById(planId);
    if (!plan) throw new NotFoundException('Plan not found.');
    if (plan.isDefault && (dto.isActive === false || dto.monthlyPrice || dto.yearlyPrice)) {
      throw new BadRequestException('The free plan must stay free and active.');
    }
    // A Stripe price cannot be edited. New customers get a new one; existing customers keep what they agreed to.
    const currencyChanged = !!dto.currency && dto.currency.toLowerCase() !== plan.currency;
    if (currencyChanged || (dto.monthlyPrice !== undefined && dto.monthlyPrice !== plan.monthlyPrice)) plan.stripeMonthlyPriceId = undefined;
    if (currencyChanged || (dto.yearlyPrice !== undefined && dto.yearlyPrice !== plan.yearlyPrice)) plan.stripeYearlyPriceId = undefined;
    plan.set(dto);
    await plan.save();
    this.audit(adminId, 'PLAN_UPDATED', plan.name);
    return plan;
  }

  async deletePlan(adminId: string, planId: string) {
    const plan = await this.plans.findById(planId);
    if (!plan) throw new NotFoundException('Plan not found.');
    if (plan.isDefault) throw new BadRequestException('The free plan cannot be deleted.');
    if (await this.subscriptions.exists({ planId: plan._id, status: { $in: ENTITLED_STATUSES } })) {
      throw new ConflictException('People are subscribed to this plan. Hide it instead.');
    }
    await plan.deleteOne();
    this.audit(adminId, 'PLAN_DELETED', plan.name);
    return { message: 'Plan deleted.' };
  }

  /** Gives someone a plan without charging them, or takes it back. */
  async grantPlan(adminId: string, userId: string, planId: string | null) {
    const id = new Types.ObjectId(userId);
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found.');
    const plan = planId ? await this.plans.findById(planId) : null;
    if (planId && !plan) throw new NotFoundException('Plan not found.');
    const current = await this.subscriptions.findOne({ userId: id });
    if (current?.source === 'stripe' && ENTITLED_STATUSES.includes(current.status)) {
      throw new ConflictException('This customer pays through Stripe. Change or cancel their subscription there first.');
    }
    await this.subscriptions.updateOne(
      { userId: id },
      { $set: { source: plan ? 'manual' : 'stripe', status: plan ? 'active' : 'none', planId: plan?._id || null, currentPeriodEnd: null, cancelAtPeriodEnd: false } },
      { upsert: true },
    );
    this.audit(adminId, plan ? 'PLAN_GRANTED' : 'PLAN_GRANT_REMOVED', `${user.email}${plan ? `: ${plan.name}` : ''}`);
    return { message: plan ? `${user.name} now has ${plan.name}.` : 'The granted plan was removed.' };
  }

  private audit(userId: string, action: string, details: string) {
    void this.auditLog.log({ userId, action, resource: 'billing', details, ipAddress: 'unknown' });
  }
}
