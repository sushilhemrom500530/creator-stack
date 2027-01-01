import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { PlatformSettings, PlatformSettingsSchema } from './schemas/platform-settings.schema';

@Module({
  imports: [AuditLogModule, MongooseModule.forFeature([{ name: PlatformSettings.name, schema: PlatformSettingsSchema }])],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
