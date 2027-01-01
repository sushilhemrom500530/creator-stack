import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { PlatformSettings, PlatformSettingsDocument } from './schemas/platform-settings.schema';
import { AuditLogService } from '../audit-log/audit-log.service';

export interface PublicSettings {
  siteName: string; supportEmail: string; announcement: string;
  registrationsEnabled: boolean; aiEnabled: boolean; maintenanceMode: boolean;
}

const DEFAULTS: PublicSettings = {
  siteName: 'CreatorStack', supportEmail: '', announcement: '', registrationsEnabled: true, aiEnabled: true, maintenanceMode: false,
};
/** Settings are read on every request, so other server instances may see a change this much later. */
const CACHE_MS = 15_000;

@Injectable()
export class SettingsService {
  private cached?: { value: PublicSettings; until: number };

  constructor(
    @InjectModel(PlatformSettings.name) private readonly model: Model<PlatformSettingsDocument>,
    private readonly auditLog: AuditLogService,
  ) {}

  async getSettings(): Promise<PublicSettings> {
    if (this.cached && this.cached.until > Date.now()) return this.cached.value;
    return this.remember(await this.model.findOne({ key: 'platform' }).lean());
  }

  async updateSettings(adminId: string, dto: UpdateSettingsDto): Promise<PublicSettings> {
    const changes = Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined));
    const saved = await this.model.findOneAndUpdate(
      { key: 'platform' }, { $set: changes }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
    void this.auditLog.log({ userId: adminId, action: 'SETTINGS_UPDATED', resource: 'settings', details: Object.keys(changes).join(', '), ipAddress: 'unknown' });
    return this.remember(saved);
  }

  private remember(saved: Partial<PublicSettings> | null): PublicSettings {
    const value = Object.fromEntries(
      Object.entries(DEFAULTS).map(([key, fallback]) => [key, saved?.[key as keyof PublicSettings] ?? fallback]),
    ) as unknown as PublicSettings;
    this.cached = { value, until: Date.now() + CACHE_MS };
    return value;
  }
}
