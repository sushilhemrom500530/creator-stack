import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { SocialPlatform } from '../../social-accounts/schemas/social-account.schema';
import { MessageDirection } from './conversation.schema';

export type MessageDocument = Message & Document;

export enum MessageStatus {
  RECEIVED = 'received',
  SENT = 'sent',
  DELIVERED = 'delivered',
  READ = 'read',
  FAILED = 'failed',
}

@Schema({ _id: false })
export class MessageAttachment {
  @Prop({ required: true })
  type: string; // image | video | audio | file | sticker | fallback ...

  @Prop()
  url?: string;

  @Prop()
  name?: string;

  /** WhatsApp file id. The file needs our token to read, so it is served through the API instead of a url. */
  @Prop()
  mediaId?: string;

  @Prop()
  mimeType?: string;
}

export const MessageAttachmentSchema = SchemaFactory.createForClass(MessageAttachment);

@Schema({ timestamps: true })
export class Message {
  @Prop({ type: Types.ObjectId, ref: 'Conversation', required: true, index: true })
  conversationId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true })
  workspaceId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SocialAccount', required: true })
  socialAccountId: Types.ObjectId;

  @Prop({ type: String, enum: SocialPlatform, required: true })
  platform: SocialPlatform;

  /** Platform message id (Messenger `mid`). Unique per connected account. */
  @Prop({ type: String, default: null })
  platformMessageId?: string | null;

  @Prop({ type: String, enum: MessageDirection, required: true })
  direction: MessageDirection;

  @Prop({ required: true })
  senderId: string;

  @Prop({ required: true })
  recipientId: string;

  @Prop({ default: '' })
  text: string;

  @Prop({ type: [MessageAttachmentSchema], default: [] })
  attachments: MessageAttachment[];

  @Prop({ type: String, enum: MessageStatus, default: MessageStatus.RECEIVED })
  status: MessageStatus;

  @Prop({ type: Date, required: true })
  sentAt: Date;

  /** Why the platform could not deliver an outbound message. */
  @Prop({ type: String, default: null })
  errorMessage?: string | null;

  /** The person took the message back; its content is removed here too. */
  @Prop({ default: false })
  unsent: boolean;

  /** Dashboard user who sent an outbound reply (null for replies sent from Facebook itself). */
  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  sentByUserId?: Types.ObjectId | null;
}

export const MessageSchema = SchemaFactory.createForClass(Message);

MessageSchema.index({ conversationId: 1, sentAt: -1 });
MessageSchema.index(
  { socialAccountId: 1, platformMessageId: 1 },
  { unique: true, partialFilterExpression: { platformMessageId: { $type: 'string' } } },
);
