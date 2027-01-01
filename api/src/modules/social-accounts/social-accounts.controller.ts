import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery, ApiParam } from '@nestjs/swagger';
import type { Response, Request } from 'express';
import { ConfigService } from '@nestjs/config';
import { SocialAccountsService } from './social-accounts.service';
import { CompleteOAuthDto, UpdateAccountDto } from './dto';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { SocialPlatform } from './schemas/social-account.schema';
import { Public } from '../../common/decorators/public.decorator';
import { sameText } from '../../common/utils/compare.util';
import { validateOAuthState } from '../../common/utils/oauth-state.util';

@ApiTags('Social Accounts')
@Controller('social-accounts')
export class SocialAccountsController {
  private readonly logger = new Logger(SocialAccountsController.name);

  constructor(
    private readonly socialAccountsService: SocialAccountsService,
    private readonly configService: ConfigService,
  ) {}

  @Public()
  @Get('webhooks/facebook')
  @ApiOperation({ summary: 'Verify the Meta Facebook webhook subscription' })
  verifyFacebookWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const verifyToken = this.configService.get<string>('social.meta.webhookVerifyToken');
    if (
      verifyToken &&
      mode === 'subscribe' &&
      typeof token === 'string' && sameText(token, verifyToken) &&
      typeof challenge === 'string'
    ) {
      return res.status(HttpStatus.OK).type('text/plain').send(challenge);
    }

    return res.sendStatus(HttpStatus.FORBIDDEN);
  }

  /**
   * PHASE 04: Generate OAuth authorization URL
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('oauth/:platform/authorize')
  @ApiOperation({ summary: 'Generate OAuth authorization URL with CSRF-protected state' })
  @ApiParam({ name: 'platform', enum: SocialPlatform })
  @ApiQuery({ name: 'workspaceId', required: true })
  @ApiQuery({ name: 'frontendUrl', required: false })
  @ApiQuery({ name: 'display', required: false, enum: ['popup', 'page'], description: 'popup = compact consent window that reports back to the opener' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Authorization URL and state generated' })
  async getAuthorizationUrl(
    @Param('platform') platform: SocialPlatform,
    @Query('workspaceId') workspaceId: string,
    @CurrentUser('userId') userId: string,
    @Query('frontendUrl') frontendUrlQuery?: string,
    @Query('display') display?: string,
    @Req() req?: Request,
  ) {
    let cleanFrontendUrl: string | undefined;
    const origin = frontendUrlQuery || (req?.headers?.origin as string) || (req?.headers?.referer as string);
    if (origin) {
      try {
        cleanFrontendUrl = new URL(origin).origin;
      } catch (_) {}
    }
    return this.socialAccountsService.getAuthorizationUrl(
      platform,
      workspaceId,
      userId,
      cleanFrontendUrl,
      display === 'popup' ? 'popup' : 'page',
    );
  }

  /**
   * PHASE 04: Handle OAuth Callback
   */
  @Public()
  @Get('oauth/:platform/callback')
  @ApiOperation({ summary: 'Hands a platform\'s answer to the web app, which finishes the connection as the signed-in person' })
  @ApiParam({ name: 'platform', enum: SocialPlatform })
  @ApiQuery({ name: 'code', required: false })
  @ApiQuery({ name: 'state', required: false })
  @ApiQuery({ name: 'error', required: false })
  @ApiQuery({ name: 'error_description', required: false })
  handleOAuthCallback(
    @Param('platform') platform: string,
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Query('error_description') errorDescription: string,
    @Res() res: Response,
  ) {
    const allowedOrigins = this.configService.get<string[]>('cors.origin') || [];
    let frontendUrl = allowedOrigins[0] || 'http://localhost:3000';
    let display = 'page';
    try {
      const payload = validateOAuthState(state);
      // Only redirect back to a known frontend origin (prevents open redirects).
      if (payload.frontendUrl && allowedOrigins.includes(payload.frontendUrl)) frontendUrl = payload.frontendUrl;
      if (payload.display === 'popup') display = 'popup';
    } catch {
      // Checked again, with an explanation, when the connection is completed.
    }

    // Nothing is connected here: this address is public, and anyone could be sent to it with somebody else's
    // link. The part after # never reaches a server, so the code stays out of logs and Referer headers.
    const params: Record<string, string> = { platform: String(platform), display };
    if (typeof code === 'string' && typeof state === 'string' && code && state && !error) Object.assign(params, { code, state });
    else {
      // "Cancel" in the dialog is a cancellation, not a failure.
      params.status = error === 'access_denied' ? 'cancelled' : 'error';
      this.logger.warn(`${params.platform} refused a connection: ${String(errorDescription || error || 'no code').slice(0, 300)}`);
    }
    return res.redirect(`${frontendUrl}/oauth/complete#${new URLSearchParams(params)}`);
  }

  /** Second half of connecting: only the person who started it can finish it. */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('oauth/:platform/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Finish connecting an account with the code from the platform' })
  @ApiParam({ name: 'platform', enum: SocialPlatform })
  async completeOAuth(@Param('platform') platform: SocialPlatform, @Body() dto: CompleteOAuthDto, @CurrentUser('userId') userId: string) {
    const account = await this.socialAccountsService.handleOAuthCallback(platform, dto.code, dto.state, userId);
    return {
      platform,
      accountId: account._id.toString(),
      accountName: account.accountName || '',
      // Facebook: 'profile' = the person's own account (primary connection).
      connectionType: account.metadata?.connectionType || '',
      // Facebook Pages connected in the same login, alongside the main account.
      pagesConnected: Array.isArray(account.metadata?.connectedPageIds) ? account.metadata.connectedPageIds.length : 0,
    };
  }

  /**
   * Refresh account access token
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post(':id/refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh expired or expiring access token' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Token refreshed successfully' })
  async refreshAccountToken(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.socialAccountsService.refreshAccountToken(id, userId);
  }

  /**
   * Get workspace account health summary
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('health')
  @ApiOperation({ summary: 'Get health statistics of connected accounts for a workspace' })
  @ApiQuery({ name: 'workspaceId', required: true })
  async getHealth(
    @Query('workspaceId') workspaceId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.socialAccountsService.getHealth(workspaceId, userId);
  }

  /**
   * Get all connected accounts for a workspace
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get()
  @ApiOperation({ summary: 'Get all connected social accounts for a workspace' })
  @ApiQuery({ name: 'workspaceId', required: true, description: 'Workspace ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'List of connected social accounts' })
  findAllByWorkspace(
    @Query('workspaceId') workspaceId: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.socialAccountsService.findAllByWorkspace(workspaceId, userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('platforms')
  @ApiOperation({ summary: 'List platforms and whether they can be connected on this installation' })
  getPlatforms() {
    return this.socialAccountsService.getPlatforms();
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get(':id/publish-options')
  @ApiOperation({ summary: 'Get the choices this account needs for a new post (boards, audiences)' })
  getPublishOptions(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    return this.socialAccountsService.getPublishOptions(id, userId);
  }

  /**
   * Get single account by ID
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get(':id')
  @ApiOperation({ summary: 'Get social account details by ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Social account details' })
  findOne(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    return this.socialAccountsService.findOne(id, userId);
  }

  /**
   * Update social account settings
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  @ApiOperation({ summary: 'Update social account settings' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Social account updated successfully' })
  update(
    @Param('id') id: string,
    @CurrentUser('userId') userId: string,
    @Body() updateAccountDto: UpdateAccountDto,
  ) {
    return this.socialAccountsService.update(id, userId, updateAccountDto);
  }

  /**
   * Disconnect a social account
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disconnect / revoke a social account' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Social account disconnected successfully' })
  disconnect(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    return this.socialAccountsService.disconnect(id, userId);
  }
}
