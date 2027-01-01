import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TransactionDocument = Transaction & Document;

/** A Stripe invoice as last reported by a webhook. */
@Schema({ timestamps: true })
export class Transaction {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, unique: true })
  stripeInvoiceId: string;

  @Prop() number?: string;
  @Prop() description?: string;
  @Prop({ required: true }) amount: number;
  @Prop({ required: true }) currency: string;
  @Prop({ type: String, enum: ['paid', 'failed'], required: true, index: true }) status: 'paid' | 'failed';
  @Prop() invoiceUrl?: string;
  @Prop({ type: Date, required: true, index: true }) issuedAt: Date;
}

export const TransactionSchema = SchemaFactory.createForClass(Transaction);

/** Stripe delivers events at least once; the unique id makes repeats harmless. */
@Schema({ timestamps: true })
export class BillingEvent {
  @Prop({ required: true, unique: true }) eventId: string;
  @Prop({ required: true }) type: string;
  @Prop({ type: Date, required: true, expires: 0 }) expiresAt: Date;
}
export type BillingEventDocument = BillingEvent & Document;
export const BillingEventSchema = SchemaFactory.createForClass(BillingEvent);
