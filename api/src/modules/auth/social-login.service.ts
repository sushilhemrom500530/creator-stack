import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { Status } from '../../common/enums';
import { HashUtil } from '../../common/utils';
import { SettingsService } from '../settings/settings.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AuthService } from './auth.service';

export const SOCIAL_LOGINS = ['google', 'facebook'] as const;
export type SocialLogin = (typeof SOCIAL_LOGINS)[number];

/** Why signing in stopped. The login page turns these into sentences. */
export type SocialLoginProblem = 'cancelled' | 'expired' | 'no_email' | 'use_password' | 'blocked' | 'closed' | 'failed';

class SocialLoginError extends Error {
  constructor(readonly problem: SocialLoginProblem) { super(problem); }
}

interface Identity { id: string; email: string; emailVerified: boolean; name: string; avatar?: string }

const CODE_TTL_MS = 60_000;
const TIMEOUT_MS = 15_000;
const hashCode = (code: string, nonce: string) => createHash('sha256').update(`${code}.${nonce}`).digest('hex');

/**
 * Sign-in with Google or Facebook.
 *
 * The browser goes start -> provider -> callback, and comes back to the login page with a one-time code.
 * The page exchanges the code together with a nonce only it knows, so tokens never appear in an address
 * and a code made for someone else cannot be used to sign a visitor into the wrong account.
 */
@Injectable()
export class SocialLoginService {
  private readonly logger = new Logger(SocialLoginService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
    private readonly auth: AuthService,
  ) {}

  private credentials(provider: SocialLogin) {
    const read = (key: string) => this.config.get<string>(key) || '';
    return provider === 'google'
      ? { id: read('GOOGLE_CLIENT_ID'), secret: read('GOOGLE_CLIENT_SECRET'), callback: read('GOOGLE_CALLBACK_URL') }
      : { id: read('social.meta.appId'), secret: read('social.meta.appSecret'), callback: read('FACEBOOK_LOGIN_CALLBACK_URL') };
  }

  /** Providers with complete settings; the login page shows a button for each. */
  available(): SocialLogin[] {
    return SOCIAL_LOGINS.filter((provider) => Object.values(this.credentials(provider)).every(Boolean));
  }

  private assertAvailable(provider: string): asserts provider is SocialLogin {
    if (!this.available().includes(provider as SocialLogin)) throw new BadRequestException('This way of signing in is not available.');
  }

  start(provider: string): { url: string; state: string } {
    this.assertAvailable(provider);
    const { id, callback } = this.credentials(provider);
    const state = randomBytes(24).toString('hex');
    const query = new URLSearchParams({ client_id: id, redirect_uri: callback, response_type: 'code', state });
    if (provider === 'google') {
      query.set('scope', 'openid email profile');
      query.set('prompt', 'select_account');
      return { url: `https://accounts.google.com/o/oauth2/v2/auth?${query}`, state };
    }
    query.set('scope', 'public_profile,email');
    return { url: `https://www.facebook.com/${this.graphVersion()}/dialog/oauth?${query}`, state };
  }

  private graphVersion() {
    return this.config.get<string>('social.meta.graphVersion') || 'v21.0';
  }

  /** Returns the one-time code for the login page, or the reason there is none. */
  async finish(provider: string, code: string | undefined, nonce: string): Promise<{ code: string } | { problem: SocialLoginProblem }> {
    this.assertAvailable(provider);
    if (!code) return { problem: 'cancelled' };
    try {
      const identity = provider === 'google' ? await this.google(code) : await this.facebook(code);
      const user = await this.findOrCreate(provider, identity);
      const oneTime = randomBytes(32).toString('hex');
      await this.users.updateOne({ _id: user._id }, { $set: { loginCode: { hash: hashCode(oneTime, nonce), expiresAt: new Date(Date.now() + CODE_TTL_MS) } } });
      return { code: oneTime };
    } catch (error) {
      if (error instanceof SocialLoginError) return { problem: error.problem };
      this.logger.warn(`${provider} sign-in failed: ${(error as Error).message}`);
      return { problem: 'failed' };
    }
  }

  async exchange(code: string, nonce: string, req?: unknown) {
    const user = await this.users.findOneAndUpdate(
      { 'loginCode.hash': hashCode(code, nonce), 'loginCode.expiresAt': { $gt: new Date() }, status: Status.ACTIVE, isDeleted: { $ne: true } },
      { $unset: { loginCode: 1 } },
      { returnDocument: 'after' },
    );
    if (!user) throw new UnauthorizedException('This sign-in has expired. Please try again.');
    const { tokens } = await this.auth.startSession(user, req);
    return { user: this.auth.publicUser(user), ...tokens };
  }

  private async findOrCreate(provider: SocialLogin, identity: Identity): Promise<UserDocument> {
    const login = { provider, id: identity.id };
    let user = await this.users.findOne({ socialLogins: { $elemMatch: login } });
    if (!user) {
      if (!identity.email) throw new SocialLoginError('no_email');
      user = await this.users.findOne({ email: identity.email });
      if (user) {
        // Without proof that the provider checked this address, linking would hand over someone else's account.
        if (!identity.emailVerified) throw new SocialLoginError('use_password');
        if (user.status === Status.ACTIVE && !user.isDeleted) {
          // Whoever opened the account before the address was proved may not be its owner: their access ends here.
          await this.users.updateOne({ _id: user._id }, user.emailUnverified
            ? { $set: { socialLogins: [login], sessions: [], emailUnverified: false } }
            : { $push: { socialLogins: login } });
        }
      }
    }
    if (user) {
      if (user.isDeleted || user.status !== Status.ACTIVE) throw new SocialLoginError('blocked');
      return user;
    }
    if (!(await this.settings.getSettings()).registrationsEnabled) throw new SocialLoginError('closed');
    return this.users.create({
      name: identity.name || identity.email.split('@')[0], email: identity.email, avatar: identity.avatar, socialLogins: [login], emailUnverified: !identity.emailVerified,
      // Nobody knows this password; the person can set their own through "Forgot password".
      password: await HashUtil.hash(randomBytes(32).toString('hex')),
    });
  }

  private async request(url: string, init: RequestInit = {}): Promise<any> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error) throw new Error(`HTTP ${response.status} ${body.error?.message || body.error_description || ''}`.trim());
    return body;
  }

  private async google(code: string): Promise<Identity> {
    const { id, secret, callback } = this.credentials('google');
    const token = await this.request('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: callback, grant_type: 'authorization_code' }),
    });
    const me = await this.request('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (!me.sub) throw new Error('Google returned no account.');
    return { id: String(me.sub), email: String(me.email || '').toLowerCase(), emailVerified: me.email_verified === true, name: me.name || '', avatar: me.picture };
  }

  private async facebook(code: string): Promise<Identity> {
    const { id, secret, callback } = this.credentials('facebook');
    const graph = `https://graph.facebook.com/${this.graphVersion()}`;
    const token = await this.request(`${graph}/oauth/access_token?${new URLSearchParams({ client_id: id, client_secret: secret, redirect_uri: callback, code })}`);
    const me = await this.request(`${graph}/me?fields=id,name,email`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (!me.id) throw new Error('Facebook returned no account.');
    return { id: String(me.id), email: String(me.email || '').toLowerCase(), emailVerified: false, name: me.name || '' };
  }
}
