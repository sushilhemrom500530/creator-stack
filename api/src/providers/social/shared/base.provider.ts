import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SocialPlatform } from '../../../modules/social-accounts/schemas/social-account.schema';
import { SocialProvider } from '../social-provider.interface';
import { PublishPostInput, PublishResult, SocialAccountContext, SocialProfile, TokenResult } from '../social-provider.types';
import { PlatformError } from './platform-http';

export interface PlatformCredentials {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  scopes: string[];
}

/** What every directly connected (non-Meta) platform has in common. Decorated so subclasses receive the configuration. */
@Injectable()
export abstract class BasePlatformProvider implements SocialProvider {
  abstract readonly platform: SocialPlatform;
  /** Name shown to people, e.g. in errors. */
  protected abstract readonly label: string;
  /** Key of this platform's credentials in the `social` configuration. */
  protected abstract readonly configKey: string;
  protected readonly logger = new Logger(this.constructor.name);

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    const { clientId, clientSecret } = this.config.get<Partial<PlatformCredentials>>(`social.${this.configKey}`) ?? {};
    return Boolean(clientId && clientSecret);
  }

  protected credentials(redirectUri?: string): PlatformCredentials {
    if (!this.isConfigured()) throw new BadRequestException(`${this.label} is not available yet. The site owner has to set it up first.`);
    const value = this.config.getOrThrow<PlatformCredentials>(`social.${this.configKey}`);
    return { ...value, callbackUrl: redirectUri || value.callbackUrl };
  }

  abstract getAuthorizationUrl(state: string, redirectUri?: string): string;
  abstract exchangeCode(code: string, redirectUri?: string, state?: string): Promise<TokenResult>;
  abstract getAccount(accessToken: string): Promise<SocialProfile>;
  protected abstract send(account: SocialAccountContext, post: PublishPostInput): Promise<{ id: string; url?: string }>;

  async publishPost(account: SocialAccountContext, post: PublishPostInput): Promise<PublishResult> {
    try {
      const { id, url } = await this.send(account, post);
      return { success: true, platformPostId: id, platformPostUrl: url, publishedAt: new Date() };
    } catch (error) {
      if (error instanceof PlatformError) {
        return { success: false, errorMessage: error.message, errorCode: error.code, requiresReauth: error.requiresReauth };
      }
      this.logger.error(`${this.label} publishing failed: ${(error as Error)?.message}`);
      return { success: false, errorMessage: `${this.label} publishing failed unexpectedly. Try again.` };
    }
  }
}
