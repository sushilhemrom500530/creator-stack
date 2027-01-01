import {
  Injectable,
  NotFoundException,
  Logger,
  ForbiddenException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { Model, Types } from 'mongoose';
import {
  SocialAccount,
  SocialAccountDocument,
  SocialAccountStatus,
  SocialPlatform,
} from './schemas/social-account.schema';
import { ConnectAccountDto, UpdateAccountDto } from './dto';
import { encryptToken, decryptToken, generateOAuthState, validateOAuthState } from '../../common/utils';
import { Workspace, WorkspaceDocument } from '../workspaces/schemas/workspace.schema';
import { assertWorkspaceCapability, WorkspaceCapability } from '../workspaces/utils/workspace-access.util';
import { AuditLogService } from '../audit-log/audit-log.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { SocialProviderFactory } from '../../providers/social/social-provider.factory';
import { PlatformError } from '../../providers/social/shared/platform-http';
import { SocialAccountContext, OAuthDisplayMode, PublishOptions, TokenResult } from '../../providers/social/social-provider.types';

/** Tokens this close to expiry are renewed before use, so an upload cannot outlive them. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', linkedin: 'LinkedIn', x: 'X', tiktok: 'TikTok', pinterest: 'Pinterest', youtube: 'YouTube', whatsapp: 'WhatsApp',
};

@Injectable()
export class SocialAccountsService {
  private readonly logger = new Logger(SocialAccountsService.name);
  /** Refreshes in progress, shared by everything that needs the same account at the same time. */
  private readonly refreshing = new Map<string, Promise<SocialAccountDocument>>();

  constructor(
    @InjectModel(SocialAccount.name) private readonly socialAccountModel: Model<SocialAccountDocument>,
    @InjectModel(Workspace.name) private readonly workspaceModel: Model<WorkspaceDocument>,
    private readonly socialProviderFactory: SocialProviderFactory,
    private readonly notificationsService: NotificationsService,
    private readonly entitlements: EntitlementsService,
    private readonly config: ConfigService,
    private readonly auditLog: AuditLogService,
  ) { }

  private audit(userId: string, action: string, account: SocialAccountDocument) {
    void this.auditLog.log({ userId, action, resource: `workspace:${account.workspaceId}`, details: `${account.platform}: ${account.accountName}`, ipAddress: 'unknown' });
  }

  /**
   * Verifies that the user has permission to manage accounts in this workspace.
   * Gracefully resolves or auto-creates user default workspace if workspaceId is 'default-workspace' or invalid.
   */
  async verifyWorkspaceAccess(workspaceId: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<WorkspaceDocument> {
    const userObjectId = new Types.ObjectId(userId);
    let workspace: WorkspaceDocument | null = null;

    if (
      workspaceId &&
      typeof workspaceId === 'string' &&
      workspaceId.length === 24 &&
      Types.ObjectId.isValid(workspaceId) &&
      workspaceId !== 'default-workspace' &&
      workspaceId !== '[object Object]'
    ) {
      workspace = await this.workspaceModel.findOne({
        _id: new Types.ObjectId(workspaceId),
        $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
        isDeleted: false,
      });
      // Never act on a different workspace than the one that was asked for.
      if (!workspace) throw new ForbiddenException('Workspace access denied.');
    }

    if (!workspace) {
      // Find any active workspace for this user
      workspace = await this.workspaceModel.findOne({
        $or: [{ ownerId: userObjectId }, { 'members.userId': userObjectId }],
        isDeleted: false,
      });

      // If user still has no workspace, auto-create one
      if (!workspace) {
        const slug = `workspace-${userId.substring(0, 6)}-${Date.now()}`;
        workspace = new this.workspaceModel({
          name: 'My Workspace',
          slug,
          ownerId: userObjectId,
          members: [
            {
              userId: userObjectId,
              role: 'owner',
              joinedAt: new Date(),
            },
          ],
        });
        await workspace.save();
      }
    }

    assertWorkspaceCapability(workspace, userId, capability);
    return workspace;
  }

  /**
   * PHASE 04: Generates the OAuth Authorization URL with CSRF-protected signed state token.
   */
  async getAuthorizationUrl(
    platform: SocialPlatform,
    workspaceId: string,
    userId: string,
    frontendUrl?: string,
    display: OAuthDisplayMode = 'page',
  ): Promise<{ authUrl: string; state: string; platform: SocialPlatform }> {
    const workspace = await this.verifyWorkspaceAccess(workspaceId, userId, 'manage');

    if (!this.socialProviderFactory.hasProvider(platform)) {
      throw new BadRequestException(`Platform '${platform}' provider is not yet implemented or configured.`);
    }

    const state = generateOAuthState({
      userId,
      workspaceId: workspace._id.toString(),
      platform,
      frontendUrl,
      display,
    });

    const provider = this.socialProviderFactory.getProvider(platform);
    const authUrl = provider.getAuthorizationUrl(state, undefined, { display });

    this.logger.log(`Generated OAuth authorization URL for [${platform}] in workspace ${workspace._id}`);
    return { authUrl, state, platform };
  }

  /**
   * PHASE 04: Validates OAuth callback state, exchanges code for tokens, and connects the account.
   */
  async handleOAuthCallback(
    platform: SocialPlatform,
    code: string,
    state: string,
    userId: string,
  ): Promise<SocialAccountDocument> {
    const statePayload = validateOAuthState(state);

    if (statePayload.platform !== platform) {
      throw new BadRequestException(`OAuth state platform mismatch: expected '${platform}', got '${statePayload.platform}'.`);
    }

    // Otherwise someone could send their own connect link to another person and receive that person's account.
    if (statePayload.userId !== userId) {
      throw new ForbiddenException('This connection was started from another CreatorStack account. Open Connected Accounts and start again.');
    }
    const workspaceId = statePayload.workspaceId;

    await this.verifyWorkspaceAccess(workspaceId, userId, 'manage');

    const provider = this.socialProviderFactory.getProvider(platform);
    const tokenResult = await provider.exchangeCode(code, undefined, state).catch((error: Error) => {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error.message);
    });
    const account = await this.connectFromTokenResult(provider, platform, userId, workspaceId, tokenResult);

    // Further accounts authorized in the same login (e.g. Facebook Pages shared alongside the
    // person's own account). Each is independent: one failing never undoes the others.
    const extra = tokenResult.additionalAccounts || [];
    if (extra.length > 0) {
      const connectedIds: string[] = [];
      for (const extraResult of extra) {
        try {
          const connected = await this.connectFromTokenResult(provider, platform, userId, workspaceId, extraResult);
          connectedIds.push(connected.platformAccountId);
        } catch (error: any) {
          this.logger.warn(
            `Could not connect additional ${platform} account [${extraResult.profile?.platformAccountId}]: ${error.message}`,
          );
        }
      }
      account.metadata = { ...(account.metadata || {}), connectedPageIds: connectedIds };
      account.markModified('metadata');
      await account.save();
    }

    return account;
  }

  /** Saves one connection from a token exchange (create or reconnect) and runs the post-connect hook. */
  private async connectFromTokenResult(
    provider: ReturnType<SocialProviderFactory['getProvider']>,
    platform: SocialPlatform,
    userId: string,
    workspaceId: string,
    tokenResult: TokenResult,
  ): Promise<SocialAccountDocument> {
    const profile = tokenResult.profile ?? (await provider.getAccount(tokenResult.accessToken));

    const platformAccountId = profile.platformAccountId || tokenResult.metadata?.instagramUserId || tokenResult.metadata?.pageId || 'unknown';
    const accountName = profile.accountName && profile.accountName !== 'Instagram Business'
      ? profile.accountName
      : tokenResult.metadata?.instagramName || tokenResult.metadata?.instagramUsername || tokenResult.metadata?.pageName || 'Connected Account';
    const username = profile.username || tokenResult.metadata?.instagramUsername;
    const profilePictureUrl = profile.profilePictureUrl || tokenResult.metadata?.profilePicture;

    const account = await this.connect(userId, {
      workspaceId,
      platform,
      platformAccountId,
      accountName,
      username,
      profilePictureUrl,
      followersCount: profile.followersCount,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      tokenExpiresAt: tokenResult.tokenExpiresAt ? tokenResult.tokenExpiresAt.toISOString() : undefined,
      scopes: tokenResult.scopes || [],
      metadata: { ...profile.metadata, ...tokenResult.metadata },
    });

    // Post-connect hook (e.g. Facebook webhook subscription). Failures here must not break the connection.
    if (provider.onAccountConnected) {
      try {
        const hookResult = await provider.onAccountConnected(
          this.buildAccountContext(account, tokenResult.accessToken, tokenResult.refreshToken),
        );
        if (hookResult?.metadata) {
          account.metadata = { ...(account.metadata || {}), ...hookResult.metadata };
          account.markModified('metadata');
          await account.save();
        }
      } catch (error: any) {
        this.logger.warn(`Post-connect hook failed for [${platform}:${platformAccountId}]: ${error.message}`);
      }
    }

    return account;
  }

  /**
   * Builds the execution context passed to social providers.
   */
  buildAccountContext(
    account: SocialAccountDocument,
    accessToken: string,
    refreshToken?: string,
  ): SocialAccountContext {
    return {
      accountId: account._id.toString(),
      workspaceId: account.workspaceId.toString(),
      userId: account.userId.toString(),
      platform: account.platform,
      platformAccountId: account.platformAccountId,
      accessToken,
      refreshToken,
      metadata: account.metadata,
    };
  }

  /**
   * Flags an account whose token was rejected by the platform so the user is prompted to reconnect.
   */
  async markNeedsReauth(accountId: string, reason: string): Promise<SocialAccountDocument | null> {
    const account = await this.socialAccountModel.findOneAndUpdate(
      { _id: new Types.ObjectId(accountId), isDeleted: false },
      { $set: { status: SocialAccountStatus.NEEDS_REAUTH, lastError: reason } },
      { new: true },
    );
    if (account) await this.notifyConnectionIssue(account, reason);
    return account;
  }

  private async notifyConnectionIssue(account: SocialAccountDocument, reason: string): Promise<void> {
    if (account.notifyErrors === false) return;
    const label = PLATFORM_LABELS[account.platform];
    try {
      // One alert per rejected token, even when publishing, inbox and insights detect it together.
      const tokenVersion = createHash('sha256').update(account.accessTokenEncrypted || '').digest('hex');
      await this.notificationsService.sendNotification({
        userId: account.userId.toString(), workspaceId: account.workspaceId.toString(),
        title: `Reconnect your ${label} account`,
        message: `${account.accountName} needs to be reconnected. ${reason}`,
        type: 'warning', category: 'token_expiry', platforms: [account.platform],
        accountName: account.accountName, eventType: 'reconnect_required',
        accountIds: [account._id.toString()],
        eventKey: `${account.platform}-connection:${account._id}:${tokenVersion}`,
        link: '/user/connected-accounts',
      });
    } catch (error: any) {
      this.logger.warn(`Could not save connection notification: ${error.message}`);
    }
  }

  /**
   * Connects or reconnects a social account with encrypted tokens at rest.
   * Callers must have proved ownership with the platform first: webhooks for `platformAccountId` are
   * delivered to every workspace that holds it, so this must never be reachable with raw user input.
   */
  async connect(userId: string, dto: ConnectAccountDto): Promise<SocialAccountDocument> {
    await this.verifyWorkspaceAccess(dto.workspaceId, userId, 'manage');

    const accessTokenEncrypted = encryptToken(dto.accessToken);
    const refreshTokenEncrypted = dto.refreshToken ? encryptToken(dto.refreshToken) : undefined;

    const existing = await this.socialAccountModel.findOne({
      workspaceId: new Types.ObjectId(dto.workspaceId),
      platformAccountId: dto.platformAccountId,
      platform: dto.platform,
      isDeleted: false,
    });

    if (existing) {
      // Alerts and private messages go to whoever looks after the connection now.
      existing.userId = new Types.ObjectId(userId);
      existing.accountName = dto.accountName;
      existing.username = dto.username || existing.username;
      existing.profilePictureUrl = dto.profilePictureUrl || existing.profilePictureUrl;
      existing.accessTokenEncrypted = accessTokenEncrypted;
      if (refreshTokenEncrypted) existing.refreshTokenEncrypted = refreshTokenEncrypted;
      // A reconnect replaces the token, so its expiry must follow the new token (null = non-expiring).
      existing.tokenExpiresAt = dto.tokenExpiresAt ? new Date(dto.tokenExpiresAt) : null;
      if (dto.scopes) existing.scopes = dto.scopes;
      if (dto.followersCount !== undefined) existing.followersCount = dto.followersCount;
      if (dto.metadata) {
        existing.metadata = { ...existing.metadata, ...dto.metadata };
        existing.markModified('metadata');
      }
      existing.status = SocialAccountStatus.ACTIVE;
      existing.lastError = null;
      existing.lastSyncedAt = new Date();

      const updated = await existing.save();
      this.logger.log(`Reconnected social account [${dto.platform}:${dto.platformAccountId}] for workspace ${dto.workspaceId}`);
      this.audit(userId, 'ACCOUNT_RECONNECTED', updated);
      return updated;
    }

    await this.entitlements.assertCanAddAccount(dto.workspaceId);
    const account = new this.socialAccountModel({
      userId: new Types.ObjectId(userId),
      workspaceId: new Types.ObjectId(dto.workspaceId),
      platform: dto.platform,
      platformAccountId: dto.platformAccountId,
      accountName: dto.accountName,
      username: dto.username,
      profilePictureUrl: dto.profilePictureUrl,
      accessTokenEncrypted,
      refreshTokenEncrypted,
      tokenExpiresAt: dto.tokenExpiresAt ? new Date(dto.tokenExpiresAt) : null,
      scopes: dto.scopes || [],
      followersCount: dto.followersCount ?? 0,
      metadata: dto.metadata || {},
      status: SocialAccountStatus.ACTIVE,
      lastSyncedAt: new Date(),
    });

    const saved = await account.save();
    this.logger.log(`Connected new social account [${dto.platform}:${dto.platformAccountId}] for workspace ${dto.workspaceId}`);
    this.audit(userId, 'ACCOUNT_CONNECTED', saved);
    return saved;
  }

  /**
   * Refreshes an expired or expiring access token using the stored refresh token.
   */
  async refreshAccountToken(accountId: string, userId: string): Promise<SocialAccountDocument> {
    return this.refreshOnce(await this.findOne(accountId, userId, 'manage'));
  }

  private refreshOnce(account: SocialAccountDocument): Promise<SocialAccountDocument> {
    const key = account._id.toString();
    const running = this.refreshing.get(key);
    if (running) return running;
    const refresh = this.performRefresh(account).finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, refresh);
    return refresh;
  }

  private async performRefresh(account: SocialAccountDocument): Promise<SocialAccountDocument> {
    if (!this.socialProviderFactory.hasProvider(account.platform)) {
      throw new BadRequestException(`Provider for platform '${account.platform}' is not configured.`);
    }

    const provider = this.socialProviderFactory.getProvider(account.platform);
    // Some platforms give no refresh token. Warn while the connection still works instead of switching it off early.
    if (!account.refreshTokenEncrypted && account.tokenExpiresAt && account.tokenExpiresAt.getTime() > Date.now()) {
      await this.notifyConnectionIssue(account, `The connection ends on ${account.tokenExpiresAt.toISOString().slice(0, 10)}. Reconnect it before then to keep posting.`);
      throw new BadRequestException(`${PLATFORM_LABELS[account.platform]} does not allow automatic renewal for this account. Reconnect it instead.`);
    }
    if (!provider.refreshToken) {
      throw new BadRequestException(`Platform '${account.platform}' does not support automatic token refresh.`);
    }

    if (!account.refreshTokenEncrypted) {
      account.status = SocialAccountStatus.NEEDS_REAUTH;
      await account.save();
      await this.notifyConnectionIssue(account, 'Re-authorization is required to refresh this connection.');
      throw new BadRequestException('No refresh token available for this account. Re-authorization required.');
    }

    const previousToken = account.accessTokenEncrypted;
    try {
      const plainRefreshToken = decryptToken(account.refreshTokenEncrypted);
      const tokenResult = await provider.refreshToken(plainRefreshToken, {
        platformAccountId: account.platformAccountId,
      });

      account.accessTokenEncrypted = encryptToken(tokenResult.accessToken);
      if (tokenResult.refreshToken) {
        account.refreshTokenEncrypted = encryptToken(tokenResult.refreshToken);
      }
      // undefined = provider did not say; null = token does not expire.
      if (tokenResult.tokenExpiresAt !== undefined) {
        account.tokenExpiresAt = tokenResult.tokenExpiresAt;
      }
      if (tokenResult.metadata) {
        account.metadata = { ...(account.metadata || {}), ...tokenResult.metadata };
        account.markModified('metadata');
      }
      account.status = SocialAccountStatus.ACTIVE;
      account.lastError = null;
      account.lastSyncedAt = new Date();

      // Retry a previously failed post-connect setup (e.g. webhook subscription) with the fresh token.
      // (also covers accounts connected before webhook subscription existed: flag is undefined)
      if (
        provider.onAccountConnected &&
        (account.metadata?.webhooksSubscribed !== true || provider.isAccountSetupOutdated?.(account.metadata))
      ) {
        const hookResult = await provider.onAccountConnected(
          this.buildAccountContext(account, tokenResult.accessToken, tokenResult.refreshToken),
        );
        if (hookResult?.metadata) {
          account.metadata = { ...(account.metadata || {}), ...hookResult.metadata };
          account.markModified('metadata');
        }
      }

      const saved = await account.save();
      this.logger.log(`Successfully refreshed access token for social account [${account.platform}:${account.platformAccountId}]`);
      return saved;
    } catch (error: any) {
      // Another server may have renewed it first; refresh tokens that work once then fail here.
      const latest = await this.socialAccountModel.findById(account._id);
      if (latest && !latest.isDeleted && latest.accessTokenEncrypted !== previousToken) return latest;
      // An outage says nothing about the connection, so it stays usable.
      if (error instanceof PlatformError && error.transient) throw error;
      account.accessTokenEncrypted = previousToken;
      account.status = SocialAccountStatus.EXPIRED;
      account.lastError = error.message;
      await account.save();
      await this.notifyConnectionIssue(account, 'The connection could not be refreshed. Please reconnect it.');
      throw new BadRequestException(`Token refresh failed: ${error.message}`);
    }
  }

  /**
   * Returns all connected accounts for a workspace (excluding encrypted secrets).
   */
  async findAllByWorkspace(workspaceId: string, userId: string): Promise<SocialAccountDocument[]> {
    const workspace = await this.verifyWorkspaceAccess(workspaceId, userId);

    return this.socialAccountModel
      .find({
        workspaceId: workspace._id,
        isDeleted: false,
      })
      .select('-accessTokenEncrypted -refreshTokenEncrypted')
      .sort({ createdAt: -1 })
      .exec();
  }

  /**
   * Returns a single connected account by ID.
   */
  async findOne(accountId: string, userId: string, capability: WorkspaceCapability = 'view'): Promise<SocialAccountDocument> {
    const account = await this.socialAccountModel.findOne({
      _id: new Types.ObjectId(accountId),
      isDeleted: false,
    });

    if (!account) {
      throw new NotFoundException('Social account not found');
    }

    await this.verifyWorkspaceAccess(account.workspaceId.toString(), userId, capability);
    return account;
  }

  /**
   * Internal method used by Publishing Workers to retrieve decrypted token.
   * Never exposed via public API controllers.
   */
  async getDecryptedTokens(accountId: string): Promise<{ accessToken: string; refreshToken?: string }> {
    const stored = await this.socialAccountModel.findById(accountId);
    if (!stored || stored.isDeleted) {
      throw new NotFoundException('Social account not found');
    }
    const account = await this.withFreshToken(stored);

    const accessToken = decryptToken(account.accessTokenEncrypted);
    const refreshToken = account.refreshTokenEncrypted ? decryptToken(account.refreshTokenEncrypted) : undefined;

    return { accessToken, refreshToken };
  }

  /** Renews a token that is about to expire. X tokens last two hours, Google's one and TikTok's a day. */
  private async withFreshToken(account: SocialAccountDocument): Promise<SocialAccountDocument> {
    const remaining = account.tokenExpiresAt ? account.tokenExpiresAt.getTime() - Date.now() : Infinity;
    if (remaining > REFRESH_MARGIN_MS || !account.refreshTokenEncrypted) return account;
    if (!this.socialProviderFactory.hasProvider(account.platform) || !this.socialProviderFactory.getProvider(account.platform).refreshToken) return account;
    try {
      return await this.refreshOnce(account);
    } catch (error) {
      if (remaining > 0 && error instanceof PlatformError && error.transient) return account;
      throw error;
    }
  }

  /** Platforms that can be connected, and whether this installation has credentials for them. */
  getPlatforms(): { platform: SocialPlatform; available: boolean }[] {
    return Object.values(SocialPlatform).map((platform) => ({
      platform,
      available: platform === SocialPlatform.WHATSAPP
        ? !!this.config.get('social.whatsapp.webhookVerifyToken') && !!this.config.get('social.meta.appSecret')
        : this.socialProviderFactory.hasProvider(platform) && (this.socialProviderFactory.getProvider(platform).isConfigured?.() ?? true),
    }));
  }

  /** Choices needed before posting to this account, e.g. Pinterest boards or TikTok audiences. */
  async getPublishOptions(accountId: string, userId: string): Promise<PublishOptions> {
    if (!Types.ObjectId.isValid(accountId)) throw new BadRequestException('Invalid account.');
    const account = await this.findOne(accountId, userId, 'content');
    const provider = this.socialProviderFactory.hasProvider(account.platform) ? this.socialProviderFactory.getProvider(account.platform) : undefined;
    if (!provider?.getPublishOptions) return {};
    const { accessToken } = await this.getDecryptedTokens(accountId);
    try {
      return await provider.getPublishOptions(this.buildAccountContext(account, accessToken));
    } catch (error) {
      if (error instanceof PlatformError && error.requiresReauth) await this.markNeedsReauth(accountId, error.message);
      throw error;
    }
  }

  /**
   * Updates account configuration & automation flags.
   */
  async update(accountId: string, userId: string, updateDto: UpdateAccountDto): Promise<SocialAccountDocument> {
    const account = await this.findOne(accountId, userId, 'manage');
    Object.assign(account, updateDto);
    return account.save();
  }

  /**
   * Disconnects / revokes an account.
   */
  async disconnect(accountId: string, userId: string): Promise<{ message: string }> {
    const account = await this.findOne(accountId, userId, 'manage');

    // Best-effort platform cleanup (e.g. stop Facebook webhooks for this Page).
    if (this.socialProviderFactory.hasProvider(account.platform) && !(await this.pageInUseElsewhere(account))) {
      const provider = this.socialProviderFactory.getProvider(account.platform);
      if (provider.onAccountDisconnected && account.accessTokenEncrypted) {
        try {
          await provider.onAccountDisconnected(
            this.buildAccountContext(account, decryptToken(account.accessTokenEncrypted)),
          );
        } catch (error: any) {
          this.logger.warn(`Disconnect hook failed for account ${accountId}: ${error.message}`);
        }
      }
    }

    account.isDeleted = true;
    account.status = SocialAccountStatus.REVOKED;
    account.deletedAt = new Date();
    await account.save();
    // A disconnected account's keys have no further use.
    await this.socialAccountModel.updateOne({ _id: account._id }, { $set: { accessTokenEncrypted: '' }, $unset: { refreshTokenEncrypted: '' } });

    this.logger.log(`Disconnected social account ${accountId}`);
    this.audit(userId, 'ACCOUNT_DISCONNECTED', account);
    return { message: 'Social account disconnected successfully' };
  }

  /** A Page has one webhook subscription, shared by every workspace using it and by its linked Instagram account. */
  private async pageInUseElsewhere(account: SocialAccountDocument): Promise<boolean> {
    const pageId = account.platform === SocialPlatform.FACEBOOK ? account.platformAccountId : account.metadata?.facebookPageId;
    if (!pageId) return false;
    return !!(await this.socialAccountModel.exists({
      _id: { $ne: account._id },
      isDeleted: false,
      $or: [
        { platform: SocialPlatform.FACEBOOK, platformAccountId: pageId },
        { platform: SocialPlatform.INSTAGRAM, 'metadata.facebookPageId': pageId },
      ],
    }));
  }

  /**
   * Returns accounts health statistics per workspace.
   */
  async getHealth(workspaceId: string, userId: string) {
    await this.verifyWorkspaceAccess(workspaceId, userId);

    const accounts = await this.socialAccountModel.find({
      workspaceId: new Types.ObjectId(workspaceId),
      isDeleted: false,
    });

    return {
      total: accounts.length,
      active: accounts.filter((a) => a.status === SocialAccountStatus.ACTIVE).length,
      expired: accounts.filter((a) => a.status === SocialAccountStatus.EXPIRED).length,
      error: accounts.filter((a) => a.status === SocialAccountStatus.ERROR).length,
      needsReauth: accounts.filter((a) => a.status === SocialAccountStatus.NEEDS_REAUTH).length,
      accounts: accounts.map((a) => ({
        id: a._id,
        platform: a.platform,
        accountName: a.accountName,
        username: a.username,
        status: a.status,
        tokenExpiresAt: a.tokenExpiresAt,
        lastSyncedAt: a.lastSyncedAt,
        lastError: a.lastError,
      })),
    };
  }
}
