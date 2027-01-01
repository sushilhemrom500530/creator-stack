import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PlanDocument = Plan & Document;

/** Usage limits. `null` means unlimited. Accounts and AI tokens are shared by all of the owner's workspaces. */
@Schema({ _id: false })
export class PlanLimits {
  @Prop({ type: Number, default: 1 }) workspaces: number | null;
  @Prop({ type: Number, default: 3 }) socialAccounts: number | null;
  @Prop({ type: Number, default: 1 }) membersPerWorkspace: number | null;
  @Prop({ type: Number, default: 100_000 }) aiTokensPerMonth: number | null;
}
const PlanLimitsSchema = SchemaFactory.createForClass(PlanLimits);

@Schema({ timestamps: true })
export class Plan {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ trim: true, default: '' })
  description: string;

  /** Amounts are in the currency's smallest unit (cents). */
  @Prop({ required: true, min: 0 })
  monthlyPrice: number;

  @Prop({ required: true, min: 0 })
  yearlyPrice: number;

  @Prop({ default: 'usd', lowercase: true })
  currency: string;

  @Prop({ default: 0, min: 0 })
  trialDays: number;

  @Prop({ type: [String], default: [] })
  features: string[];

  @Prop({ type: PlanLimitsSchema, default: () => ({}) })
  limits: PlanLimits;

  /** What people without a paid subscription get. Exactly one plan has this. */
  @Prop({ default: false })
  isDefault: boolean;

  @Prop({ default: false })
  isPopular: boolean;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ default: 0 })
  sortOrder: number;

  @Prop() stripeProductId?: string;
  @Prop() stripeMonthlyPriceId?: string;
  @Prop() stripeYearlyPriceId?: string;
}

export const PlanSchema = SchemaFactory.createForClass(Plan);
PlanSchema.index({ isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });
