import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SentimentReportDocument = SentimentReport & Document;

/** The latest AI reading of the messages people sent to a workspace. */
@Schema({ timestamps: true })
export class SentimentReport {
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true, unique: true })
  workspaceId: Types.ObjectId;

  @Prop({ required: true })
  positive: number;

  @Prop({ required: true })
  neutral: number;

  @Prop({ required: true })
  negative: number;

  @Prop({ type: [String], default: [] })
  themes: string[];

  @Prop({ required: true })
  analyzedAt: Date;
}

export const SentimentReportSchema = SchemaFactory.createForClass(SentimentReport);
