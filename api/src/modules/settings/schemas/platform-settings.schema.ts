import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PlatformSettingsDocument = PlatformSettings & Document;

/** A single document with the fixed key "platform". */
@Schema({ timestamps: true, collection: 'platform_settings' })
export class PlatformSettings {
  @Prop({ required: true, unique: true, default: 'platform' }) key: string;
  @Prop({ default: 'CreatorStack' }) siteName: string;
  @Prop({ default: '' }) supportEmail: string;
  /** Shown to every signed-in user. Empty hides it. */
  @Prop({ default: '' }) announcement: string;
  @Prop({ default: true }) registrationsEnabled: boolean;
  @Prop({ default: true }) aiEnabled: boolean;
  /** Only administrators can use the app while this is on. */
  @Prop({ default: false }) maintenanceMode: boolean;
}

export const PlatformSettingsSchema = SchemaFactory.createForClass(PlatformSettings);
