import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { WorkspaceRole } from './workspace.schema';

export type WorkspaceInviteDocument = WorkspaceInvite & Document;

/**
 * An invitation waiting for an answer. It is matched by email address, which sign-up verifies,
 * so people can be invited before they have an account.
 */
@Schema({ timestamps: true })
export class WorkspaceInvite {
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true })
  workspaceId: Types.ObjectId;

  @Prop({ required: true, lowercase: true, trim: true, index: true })
  email: string;

  @Prop({ type: String, enum: WorkspaceRole, required: true })
  role: WorkspaceRole;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  invitedBy: Types.ObjectId;

  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;
}

export const WorkspaceInviteSchema = SchemaFactory.createForClass(WorkspaceInvite);
WorkspaceInviteSchema.index({ workspaceId: 1, email: 1 }, { unique: true });
