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
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery, ApiParam } from '@nestjs/swagger';
import type { Response, Request } from 'express';
import { ConfigService } from '@nestjs/config';
import { SocialAccountsService } from './social-accounts.service';
import { ConnectAccountDto, UpdateAccountDto } from './dto';
import { CurrentUser } from '../../common/decorators';
import { JwtAuthGuard } from '../auth/guards';
import { SocialPlatform } from './schemas/social-account.schema';
import { Public } from '../../common/decorators/public.decorator';
import { validateOAuthState } from '../../common/utils/oauth-state.util';

@ApiTags('Social Accounts')
@Controller('social-accounts')
export class SocialAccountsController {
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
      token === verifyToken &&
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
  @ApiQuery({ name: 'redirectUri', required: false })
  @ApiQuery({ name: 'frontendUrl', required: false })
  @ApiQuery({ name: 'display', required: false, enum: ['popup', 'page'], description: 'popup = compact consent window that reports back to the opener' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Authorization URL and state generated' })
  async getAuthorizationUrl(
    @Param('platform') platform: SocialPlatform,
    @Query('workspaceId') workspaceId: string,
    @CurrentUser('userId') userId: string,
    @Query('redirectUri') redirectUri?: string,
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
      redirectUri,
      cleanFrontendUrl,
      display === 'popup' ? 'popup' : 'page',
    );
  }

  /**
   * PHASE 04: Handle OAuth Callback
   */
  @Public()
  @Get('oauth/:platform/callback')
  @ApiOperation({ summary: 'OAuth callback receiver from third-party social networks' })
  @ApiParam({ name: 'platform', enum: SocialPlatform })
  @ApiQuery({ name: 'code', required: false })
  @ApiQuery({ name: 'state', required: false })
  @ApiQuery({ name: 'error', required: false })
  @ApiQuery({ name: 'error_description', required: false })
  async handleOAuthCallback(
    @Param('platform') platform: SocialPlatform,
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Query('error_description') errorDescription: string,
    @Res() res: Response,
  ) {
    const allowedOrigins = (process.env.CORS_ORIGIN || '')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean);
    let frontendUrl = allowedOrigins[0] || 'http://localhost:3000';
    let isPopup = false;
    if (state) {
      try {
        const payload = validateOAuthState(state);
        // Only redirect back to a known frontend origin (prevents open redirects).
        if (payload.frontendUrl && allowedOrigins.includes(payload.frontendUrl.replace(/\/$/, ''))) {
          frontendUrl = payload.frontendUrl;
        }
        isPopup = payload.display === 'popup';
      } catch (_) {}
    }

    // Popup flows land on a lightweight page that hands the result to the opener and closes itself;
    // full-page flows return to the connected-accounts screen.
    const resultPath = isPopup ? '/oauth/complete' : '/user/connected-accounts';
    const redirectWith = (params: Record<string, string>) =>
      res.redirect(`${frontendUrl}${resultPath}?${new URLSearchParams(params).toString()}`);

    if (error || !code) {
      // User pressed "Cancel"/"Not now" in the dialog: report it as a cancellation, not a failure.
      const cancelled = error === 'access_denied';
      const errorMsg = errorDescription || error || 'Authorization was denied or cancelled.';
      return redirectWith({ status: cancelled ? 'cancelled' : 'error', platform, message: errorMsg });
    }

    try {
      const account = await this.socialAccountsService.handleOAuthCallback(platform, code, state);
      return redirectWith({
        status: 'success',
        platform,
        accountId: account._id.toString(),
        accountName: account.accountName || '',
        // Facebook: 'profile' = the person's own account (primary connection).
        connectionType: account.metadata?.connectionType || '',
        // Facebook Pages connected in the same login, alongside the main account.
        pagesConnected: String(Array.isArray(account.metadata?.connectedPageIds) ? account.metadata.connectedPageIds.length : 0),
      });
    } catch (error: any) {
      return redirectWith({ status: 'error', platform, message: error.message });
    }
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
   * Connect a social account manually
   */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('connect')
  @ApiOperation({ summary: 'Connect a social account to a workspace' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Social account connected successfully' })
  connect(
    @CurrentUser('userId') userId: string,
    @Body() connectAccountDto: ConnectAccountDto,
  ) {
    return this.socialAccountsService.connect(userId, connectAccountDto);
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
