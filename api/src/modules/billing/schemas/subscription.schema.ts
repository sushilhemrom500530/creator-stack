import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SubscriptionDocument = Subscription & Document;
export type BillingInterval = 'month' | 'year';

/** `past_due` keeps access while Stripe retries the payment. */
export const ENTITLED_STATUSES = ['active', 'trialing', 'past_due'];

/** One per customer. It covers every workspace that person owns. */
@Schema({ timestamps: true })
export class Subscription {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Plan', default: null })
  planId?: Types.ObjectId | null;

  /** `manual` plans are granted by an admin and never billed. */
  @Prop({ type: String, enum: ['stripe', 'manual'], default: 'stripe' })
  source: 'stripe' | 'manual';

  @Prop({ default: 'none', index: true })
  status: string;

  @Prop({ type: String, enum: ['month', 'year'], default: 'month' })
  interval: BillingInterval;

  @Prop({ index: true })
  stripeCustomerId?: string;

  @Prop({ index: true })
  stripeSubscriptionId?: string;

  @Prop({ type: Date, default: null })
  currentPeriodEnd?: Date | null;

  @Prop({ default: false })
  cancelAtPeriodEnd: boolean;

  @Prop({ default: false })
  trialUsed: boolean;
}

export const SubscriptionSchema = SchemaFactory.createForClass(Subscription);
