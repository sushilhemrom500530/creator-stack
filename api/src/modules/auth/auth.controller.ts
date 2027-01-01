import { BadRequestException, Controller, Post, Get, Delete, Body, HttpCode, HttpStatus, Req, Res, Param, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService, IssuedTokens } from './auth.service';
import { LoginDto, RegisterDto, VerifyOtpDto, ResendOtpDto, ForgotPasswordDto, VerifyForgotOtpDto, ResetPasswordDto, ChangePasswordDto } from './dto';
import { SocialLoginService } from './social-login.service';
import { SocialLoginCodeDto } from './dto/social-login.dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { REFRESH_COOKIE, refreshCookieOptions } from './utils/refresh-cookie.util';

/** Password and code guessing is limited far below the global API limit. */
const Sensitive = () => Throttle({ default: { limit: 10, ttl: 60_000 } });

const STATE_COOKIE = 'cs_login_state';

@Controller('auth')
@UseGuards(JwtAuthGuard)
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly config: ConfigService, private readonly socialLogin: SocialLoginService) { }

  @Public()
  @Get('providers')
  providers() {
    return this.socialLogin.available();
  }

  /** `nonce` is made by the login page, which needs it again to finish. */
  @Public()
  @Sensitive()
  @Get(':provider/start')
  startSocialLogin(@Param('provider') provider: string, @Query('nonce') nonce: string, @Res() res: Response) {
    if (!/^[a-f0-9]{32,64}$/.test(nonce || '')) throw new BadRequestException('Please start again from the login page.');
    const { url, state } = this.socialLogin.start(provider);
    res.cookie(STATE_COOKIE, `${state}.${nonce}`, { httpOnly: true, secure: this.isProduction(), sameSite: 'lax', path: '/api/v1/auth', maxAge: 600_000 });
    res.redirect(url);
  }

  @Public()
  @Sensitive()
  @Get(':provider/callback')
  async socialLoginCallback(
    @Param('provider') provider: string, @Query('code') code: string | undefined, @Query('state') state: string | undefined,
    @Req() req: Request, @Res() res: Response,
  ) {
    const [expected, nonce] = String(req.cookies?.[STATE_COOKIE] || '').split('.');
    res.clearCookie(STATE_COOKIE, { path: '/api/v1/auth' });
    const result = !expected || !nonce || state !== expected ? { problem: 'expired' } : await this.socialLogin.finish(provider, code, nonce);
    // The code goes after "#", which browsers do not send to servers or in the Referer header.
    res.redirect(`${this.config.get<string>('app.frontendUrl')}/auth/login${'code' in result ? `#code=${result.code}` : `?problem=${result.problem}`}`);
  }

  @Public()
  @Sensitive()
  @Post('social/complete')
  @HttpCode(HttpStatus.OK)
  async completeSocialLogin(@Body() dto: SocialLoginCodeDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withRefreshCookie(res, await this.socialLogin.exchange(dto.code, dto.nonce, req));
  }

  @Public()
  @Sensitive()
  @Post('register')
  async register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  @Public()
  @Sensitive()
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(@Body() verifyOtpDto: VerifyOtpDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withRefreshCookie(res, await this.authService.verifyOtp(verifyOtpDto, req));
  }

  @Public()
  @Sensitive()
  @Post('resend-otp')
  @HttpCode(HttpStatus.OK)
  async resendOtp(@Body() resendOtpDto: ResendOtpDto) {
    return this.authService.resendOtp(resendOtpDto);
  }

  @Public()
  @Sensitive()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withRefreshCookie(res, await this.authService.login(loginDto, req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withRefreshCookie(res, await this.authService.refresh(req.cookies?.[REFRESH_COOKIE]));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(this.isProduction()));
    return this.authService.logout(req.cookies?.[REFRESH_COOKIE]);
  }

  @Public()
  @Sensitive()
  @Post(['forgot-password', 'forget-password'])
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto);
  }

  @Public()
  @Sensitive()
  @Post(['verify-forgot-otp', 'forget-otp-verify', 'verify-reset-otp'])
  @HttpCode(HttpStatus.OK)
  async verifyForgotOtp(@Body() verifyForgotOtpDto: VerifyForgotOtpDto) {
    return this.authService.verifyForgotOtp(verifyForgotOtpDto);
  }

  @Public()
  @Sensitive()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(resetPasswordDto);
  }

  @Sensitive()
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser('sub') userId: string,
    @CurrentUser('sid') sessionId: string,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(userId, sessionId, changePasswordDto);
  }

  @Get('sessions')
  async getSessions(@CurrentUser('sub') userId: string, @CurrentUser('sid') sessionId: string) {
    return this.authService.getSessions(userId, sessionId);
  }

  @Delete('sessions')
  async revokeOtherSessions(@CurrentUser('sub') userId: string, @CurrentUser('sid') sessionId: string) {
    return this.authService.revokeOtherSessions(userId, sessionId);
  }

  @Delete('sessions/:sessionId')
  async revokeSession(@CurrentUser('sub') userId: string, @Param('sessionId') sessionId: string) {
    return this.authService.revokeSession(userId, sessionId);
  }

  private isProduction() {
    return this.config.get<string>('app.nodeEnv') === 'production';
  }

  /** Moves the refresh token into an HttpOnly cookie; page scripts never see it. */
  private withRefreshCookie<T extends IssuedTokens>(res: Response, result: T): Omit<T, 'refreshToken' | 'refreshExpiresAt'> {
    const { refreshToken, refreshExpiresAt, ...body } = result;
    if (refreshToken) res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions(this.isProduction(), refreshExpiresAt));
    return body;
  }
}
