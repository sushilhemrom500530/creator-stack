import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AnalyticsSnapshotDocument = AnalyticsSnapshot & Document;

const metric = { type: Number, default: null };

/** One account on one UTC day. A metric the platform did not return stays null; it is never stored as zero. */
@Schema({ timestamps: true })
export class AnalyticsSnapshot {
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true })
  workspaceId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SocialAccount', required: true })
  accountId: Types.ObjectId;

  @Prop({ required: true })
  platform: string;

  /** Midnight UTC at the start of the day. */
  @Prop({ required: true })
  date: Date;

  /** Total at the moment of collection, shortly after the day ended. */
  @Prop(metric)
  followers: number | null;

  @Prop(metric)
  views: number | null;

  @Prop(metric)
  reach: number | null;

  @Prop(metric)
  likes: number | null;

  @Prop(metric)
  comments: number | null;

  @Prop(metric)
  shares: number | null;

  @Prop(metric)
  engagements: number | null;
}

export const AnalyticsSnapshotSchema = SchemaFactory.createForClass(AnalyticsSnapshot);

AnalyticsSnapshotSchema.index({ accountId: 1, date: 1 }, { unique: true });
AnalyticsSnapshotSchema.index({ workspaceId: 1, date: 1 });
