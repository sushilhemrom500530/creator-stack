import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TicketDocument = Ticket & Document;

export enum TicketCategory { QUESTION = 'question', BUG = 'bug', BILLING = 'billing', ABUSE = 'abuse' }
/** `open` waits for staff, `pending` waits for the customer. */
export enum TicketStatus { OPEN = 'open', PENDING = 'pending', CLOSED = 'closed' }
export enum TicketPriority { LOW = 'low', NORMAL = 'normal', HIGH = 'high', URGENT = 'urgent' }

@Schema({ _id: true, timestamps: { createdAt: true, updatedAt: false } })
export class TicketMessage {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) authorId: Types.ObjectId;
  @Prop({ default: false }) fromStaff: boolean;
  /** Notes between staff, never sent to the customer. */
  @Prop({ default: false }) internal: boolean;
  @Prop({ required: true, trim: true }) body: string;
  createdAt?: Date;
}
const TicketMessageSchema = SchemaFactory.createForClass(TicketMessage);

/** A support request, or an abuse report when the category is `abuse`. */
@Schema({ timestamps: true })
export class Ticket {
  @Prop({ required: true, unique: true }) number: string;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true }) userId: Types.ObjectId;
  @Prop({ type: String, enum: TicketCategory, required: true }) category: TicketCategory;
  @Prop({ required: true, trim: true }) subject: string;
  /** What an abuse report is about: a link, workspace or email address. */
  @Prop({ trim: true }) reportedSubject?: string;
  @Prop({ type: String, enum: TicketStatus, default: TicketStatus.OPEN }) status: TicketStatus;
  @Prop({ type: String, enum: TicketPriority, default: TicketPriority.NORMAL }) priority: TicketPriority;
  @Prop({ type: Types.ObjectId, ref: 'User', default: null }) assignedTo?: Types.ObjectId | null;
  @Prop({ type: [TicketMessageSchema], default: [] }) messages: TicketMessage[];
  @Prop({ type: Date, default: Date.now }) lastMessageAt: Date;
}

export const TicketSchema = SchemaFactory.createForClass(Ticket);
TicketSchema.index({ status: 1, lastMessageAt: -1 });
TicketSchema.index({ userId: 1, lastMessageAt: -1 });
