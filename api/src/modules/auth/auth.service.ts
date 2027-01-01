import { Injectable, Logger, UnauthorizedException, ConflictException, BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createHash, randomInt, randomUUID } from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { TempUser, TempUserDocument } from './schemas/temp-user.schema';
import { PasswordReset, PasswordResetDocument } from './schemas/password-reset.schema';
import { LoginDto, RegisterDto, VerifyOtpDto, ResendOtpDto, ForgotPasswordDto, VerifyForgotOtpDto, ResetPasswordDto, ChangePasswordDto } from './dto';
import { HashUtil } from '../../common/utils/hash.util';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { MailService } from '../mail/mail.service';
import { UserAgentUtil } from '../../common/utils/user-agent.util';
import { Status } from '../../common/enums/status.enum';
import { SettingsService } from '../settings/settings.service';
import { AuditLogService } from '../audit-log/audit-log.service';

const OTP_TTL_MS = 3 * 60 * 1000;
const RESET_TTL_MS = 5 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const MAX_SESSIONS = 10;
/** Per account, whatever address the attempts come from. */
const MAX_LOGIN_ATTEMPTS = 10;
/** Codes one email address can be sent, so nobody can flood an inbox or keep drawing new codes to guess. */
const MAX_CODE_EMAILS = 5;
const LIMIT_WINDOW_MS = 15 * 60 * 1000;
/** Two tabs can refresh at once: the token that was just replaced stays usable this long. */
const REFRESH_GRACE_MS = 30_000;
/** Compared against when an account does not exist, so both cases take the same time. */
const DUMMY_HASH = '$2b$10$hmKPd1WjdhkVZMsElJk6tuj6LHcYZWrsiDkIOqsg0KeEY2M.KxA0a';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const generateOtp = () => randomInt(100000, 1000000).toString();

interface RefreshPayload { sub: string; sid: string; exp: number; remember?: boolean }

export interface IssuedTokens {
  accessToken: string;
  /** Absent when another tab already rotated the token; the current cookie must then be kept. */
  refreshToken?: string;
  /** Missing when the browser should forget the sign-in on closing. */
  refreshExpiresAt?: Date;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(TempUser.name) private tempUserModel: Model<TempUserDocument>,
    @InjectModel(PasswordReset.name) private resetModel: Model<PasswordResetDocument>,
    private jwtService: JwtService,
    private configService: ConfigService,
    private mailService: MailService,
    private auditLog: AuditLogService,
    private settings: SettingsService,
    private limits: RateLimitService,
  ) { }

  // ───────────────────────────── Registration ─────────────────────────────

  async register(registerDto: RegisterDto) {
    if (!(await this.settings.getSettings()).registrationsEnabled) throw new ForbiddenException('New sign-ups are closed right now.');
    const email = registerDto.email.toLowerCase().trim();
    if (await this.userModel.exists({ email })) {
      throw new ConflictException('User with this email already exists');
    }
    await this.assertMayEmailCode(email);
    await this.tempUserModel.deleteMany({ email });

    const otp = generateOtp();
    const tempUserId = new Types.ObjectId();
    const verificationToken = this.signVerificationToken(email, tempUserId.toString());
    await this.tempUserModel.create({
      _id: tempUserId,
      name: registerDto.name,
      email,
      password: await HashUtil.hash(registerDto.password),
      country: registerDto.country,
      otp: await HashUtil.hash(otp),
      verificationToken,
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    });

    this.deliverOtp(email, otp, this.mailService.sendOtpEmail(email, otp, registerDto.name));
    return {
      message: '6-digit OTP verification code sent to your email. Please verify within 3 minutes.',
      verificationToken,
      expiresInSeconds: OTP_TTL_MS / 1000,
    };
  }

  async verifyOtp(verifyOtpDto: VerifyOtpDto, req?: any) {
    const decoded = this.verifyActionToken(verifyOtpDto.verificationToken, 'email_verification',
      'Verification token has expired or is invalid. Please request a new OTP.');

    // Counting the attempt first makes parallel guesses count too.
    const tempUser = await this.tempUserModel.findOneAndUpdate(
      {
        _id: decoded.tempUserId,
        verificationToken: verifyOtpDto.verificationToken,
        expiresAt: { $gt: new Date() },
        attempts: { $not: { $gte: MAX_OTP_ATTEMPTS } },
      },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!tempUser) {
      throw new BadRequestException('This code has expired or was tried too many times. Please request a new OTP.');
    }
    if (!(await HashUtil.compare(verifyOtpDto.otp, tempUser.otp))) {
      throw new BadRequestException('Invalid 6-digit OTP code.');
    }

    if (await this.userModel.exists({ email: tempUser.email })) {
      await this.tempUserModel.deleteOne({ _id: tempUser._id });
      throw new ConflictException('User with this email already exists.');
    }

    const user = await this.userModel.create({
      name: tempUser.name,
      email: tempUser.email,
      password: tempUser.password,
      roles: tempUser.roles,
    });
    await this.tempUserModel.deleteOne({ _id: tempUser._id });

    const { tokens } = await this.startSession(user, req);
    this.audit(user, 'REGISTER', 'auth', req);
    return { message: 'Email verified successfully and account created!', user: this.publicUser(user), ...tokens };
  }

  async resendOtp(resendOtpDto: ResendOtpDto) {
    const tempUser = await this.tempUserModel.findOne({ email: resendOtpDto.email.toLowerCase().trim() });
    if (!tempUser) {
      throw new BadRequestException('Your sign-up has expired. Please register again.');
    }
    await this.assertMayEmailCode(tempUser.email);

    const otp = generateOtp();
    tempUser.otp = await HashUtil.hash(otp);
    tempUser.attempts = 0;
    tempUser.verificationToken = this.signVerificationToken(tempUser.email, String(tempUser._id));
    tempUser.expiresAt = new Date(Date.now() + OTP_TTL_MS);
    await tempUser.save();

    this.deliverOtp(tempUser.email, otp, this.mailService.sendOtpEmail(tempUser.email, otp, tempUser.name));
    return {
      message: 'A new 6-digit OTP code has been sent to your email.',
      verificationToken: tempUser.verificationToken,
      expiresInSeconds: OTP_TTL_MS / 1000,
    };
  }

  // ───────────────────────────── Sessions ─────────────────────────────

  async login(loginDto: LoginDto, req?: any) {
    const email = loginDto.email.toLowerCase().trim();
    const user = await this.userModel.findOne({ email }).select('+password');
    // Counted before checking, so parallel guesses count too, and for unknown emails as well, so the answer reveals nothing.
    // An address this person is signed in from is exempt: an attacker must not be able to lock them out at home.
    const familiar = !!req?.ip && !!user?.sessions?.some((session) => session.ip === req.ip);
    if (await this.limits.hit('login', email, LIMIT_WINDOW_MS) > MAX_LOGIN_ATTEMPTS && !familiar) {
      throw new HttpException('Too many attempts for this account. Wait 15 minutes, or reset your password.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const passwordMatches = await HashUtil.compare(loginDto.password, user?.password || DUMMY_HASH);
    if (!user || user.isDeleted || !passwordMatches) {
      if (user) this.audit(user, 'LOGIN_FAILED', 'auth', req);
      throw new UnauthorizedException('Incorrect email or password.');
    }
    if (user.status !== Status.ACTIVE) {
      this.audit(user, 'LOGIN_BLOCKED', 'auth', req, `Account status: ${user.status}`);
      throw new ForbiddenException('This account is not active. Please contact support.');
    }

    await this.limits.reset('login', email);
    const { tokens, sessionCount } = await this.startSession(user, req, loginDto.remember !== false);
    this.audit(user, 'LOGIN', 'auth', req);
    return {
      message: 'Login successful',
      user: { ...this.publicUser(user), activeBrowsersCount: sessionCount },
      ...tokens,
    };
  }

  /** Swaps a refresh token for a new pair. A replaced token being used again ends that session. */
  async refresh(refreshToken: string | undefined): Promise<IssuedTokens> {
    const expired = () => new UnauthorizedException('Your session has expired. Please log in again.');
    if (!refreshToken) throw expired();
    let payload: RefreshPayload;
    try {
      payload = this.jwtService.verify<RefreshPayload>(refreshToken, { secret: this.refreshSecret() });
    } catch {
      throw expired();
    }
    if (!payload.sub || !payload.sid) throw expired();

    const user = await this.userModel.findOne({
      _id: payload.sub, isDeleted: { $ne: true }, status: Status.ACTIVE, 'sessions.sessionId': payload.sid,
    });
    const session = user?.sessions?.find((s) => s.sessionId === payload.sid);
    if (!user || !session) throw expired();

    const presented = sha256(refreshToken);
    const next = this.signRefreshToken(String(user._id), payload.sid, payload.remember !== false);
    const rotated = await this.userModel.updateOne(
      { _id: user._id, sessions: { $elemMatch: { sessionId: payload.sid, refreshTokenHash: presented } } },
      {
        $set: {
          'sessions.$.refreshTokenHash': next.hash,
          'sessions.$.previousRefreshTokenHash': presented,
          'sessions.$.refreshedAt': new Date(),
          'sessions.$.lastActiveAt': new Date(),
        },
      },
    );
    const accessToken = this.signAccessToken(user, payload.sid);
    if (rotated.modifiedCount) return { accessToken, refreshToken: next.token, refreshExpiresAt: next.expiresAt };

    // Lost the race or replayed: read the session again to tell the two apart.
    const current = (await this.userModel.findById(user._id))?.sessions?.find((s) => s.sessionId === payload.sid);
    const inGrace = !!current?.refreshedAt && Date.now() - current.refreshedAt.getTime() < REFRESH_GRACE_MS;
    if (current?.previousRefreshTokenHash === presented && inGrace) return { accessToken };

    await this.endSession(String(user._id), payload.sid);
    this.audit(user, 'REFRESH_TOKEN_REUSED', 'auth', undefined, 'Session ended because an old refresh token was used.');
    throw expired();
  }

  /** Works with an expired access token: the refresh cookie alone identifies the session. */
  async logout(refreshToken: string | undefined) {
    if (refreshToken) {
      try {
        const payload = this.jwtService.verify<RefreshPayload>(refreshToken, { secret: this.refreshSecret() });
        await this.endSession(payload.sub, payload.sid);
      } catch { /* An invalid token has no session to end. */ }
    }
    return { message: 'Logged out successfully.' };
  }


  async getSessions(userId: string, currentSessionId?: string) {
    const user = await this.userModel.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');
    const sessions = (user.sessions || []).map((s) => ({
      sessionId: s.sessionId, ip: s.ip, browser: s.browser, os: s.os, device: s.device,
      createdAt: s.createdAt, lastActiveAt: s.lastActiveAt, current: s.sessionId === currentSessionId,
    }));
    return { lastLoginAt: user.lastLoginAt, activeBrowsersCount: sessions.length, sessions };
  }

  async revokeSession(userId: string, sessionId: string) {
    await this.endSession(userId, sessionId);
    return { message: 'Session revoked successfully.' };
  }

  async revokeOtherSessions(userId: string, currentSessionId: string) {
    await this.userModel.updateOne({ _id: userId }, { $pull: { sessions: { sessionId: { $ne: currentSessionId } } } });
    return { message: 'Logged out of all other devices.' };
  }

  // ───────────────────────────── Passwords ─────────────────────────────

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const email = forgotPasswordDto.email.toLowerCase().trim();
    const user = await this.userModel.findOne({ email, isDeleted: { $ne: true }, status: Status.ACTIVE });
    const resetId = new Types.ObjectId();

    // Over the limit nothing is sent, and the answer stays the same.
    if (await this.limits.hit('code-email', email, LIMIT_WINDOW_MS) <= MAX_CODE_EMAILS && user) {
      const otp = generateOtp();
      await this.resetModel.deleteMany({ userId: user._id });
      await this.resetModel.create({
        _id: resetId, userId: user._id, otpHash: await HashUtil.hash(otp), expiresAt: new Date(Date.now() + OTP_TTL_MS),
      });
      this.deliverOtp(email, otp, this.mailService.sendPasswordResetOtpEmail(email, otp, user.name));
    }

    // The same answer either way, so this endpoint cannot be used to find out who has an account.
    return {
      message: 'If an account exists for this email, a 6-digit code has been sent. It expires in 3 minutes.',
      resetToken: this.jwtService.sign({ resetId: resetId.toString(), type: 'password_reset' }, { expiresIn: '3m' }),
      expiresInSeconds: OTP_TTL_MS / 1000,
    };
  }

  async verifyForgotOtp(verifyForgotOtpDto: VerifyForgotOtpDto) {
    const decoded = this.verifyActionToken(verifyForgotOtpDto.resetToken, 'password_reset',
      'This code has expired. Please request a new one.');
    const reset = await this.resetModel.findOneAndUpdate(
      { _id: decoded.resetId, verified: false, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_OTP_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!reset || !(await HashUtil.compare(verifyForgotOtpDto.otp, reset.otpHash))) {
      throw new BadRequestException('Invalid or expired code. After 5 wrong tries you need to request a new one.');
    }

    reset.verified = true;
    reset.expiresAt = new Date(Date.now() + RESET_TTL_MS);
    await reset.save();
    return {
      message: 'OTP verified successfully. You can now reset your password.',
      resetToken: this.jwtService.sign({ resetId: String(reset._id), type: 'password_reset_verified' }, { expiresIn: '5m' }),
      expiresInSeconds: RESET_TTL_MS / 1000,
    };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const message = 'This password reset has expired. Please request a new code.';
    const decoded = this.verifyActionToken(resetPasswordDto.resetToken, 'password_reset_verified', message);
    const password = await HashUtil.hash(resetPasswordDto.newPassword);

    // Deleting the record is what authorizes the change, so a token works exactly once.
    const reset = await this.resetModel.findOneAndDelete({ _id: decoded.resetId, verified: true, expiresAt: { $gt: new Date() } });
    if (!reset) throw new BadRequestException(message);
    const user = await this.userModel.findOneAndUpdate(
      { _id: reset.userId, isDeleted: { $ne: true } },
      // The code proved who owns the address. Sign-ins linked before that proof may belong to someone else.
      [{ $set: { password: { $literal: password }, sessions: [], socialLogins: { $cond: [{ $eq: ['$emailUnverified', true] }, [], '$socialLogins'] }, emailUnverified: false } }],
      { updatePipeline: true },
    );
    if (!user) throw new BadRequestException(message);
    await this.limits.reset('login', user.email);

    this.audit(user, 'PASSWORD_RESET', 'auth');
    return { message: 'Password reset successfully. You can now log in with your new password.' };
  }

  async changePassword(userId: string, currentSessionId: string, changePasswordDto: ChangePasswordDto) {
    const user = await this.userModel.findById(userId).select('+password');
    if (!user) throw new UnauthorizedException('User not found.');
    if (!(await HashUtil.compare(changePasswordDto.oldPassword, user.password))) {
      throw new BadRequestException('Current password is incorrect.');
    }
    if (changePasswordDto.oldPassword === changePasswordDto.newPassword) {
      throw new BadRequestException('New password cannot be the same as your current password.');
    }

    await this.userModel.updateOne({ _id: userId }, {
      $set: { password: await HashUtil.hash(changePasswordDto.newPassword) },
      $pull: { sessions: { sessionId: { $ne: currentSessionId } } },
    });
    this.audit(user, 'PASSWORD_CHANGED', 'auth');
    return { message: 'Password changed. Other devices have been logged out.' };
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  private assertMayEmailCode(email: string) {
    return this.limits.assert('code-email', email, MAX_CODE_EMAILS, LIMIT_WINDOW_MS, 'Too many codes were requested for this email. Wait 15 minutes and try again.');
  }

  /** Used by every sign-in method so they all get the same tracked, revocable session. */
  async startSession(user: UserDocument, req?: any, remember = true): Promise<{ tokens: IssuedTokens; sessionCount: number }> {
    const sessionId = randomUUID();
    const refresh = this.signRefreshToken(String(user._id), sessionId, remember);
    const userAgent = String(req?.headers?.['user-agent'] || '');
    const now = new Date();
    const updated = await this.userModel.findOneAndUpdate(
      { _id: user._id },
      {
        $set: { lastLoginAt: now },
        $push: {
          sessions: {
            $each: [{
              sessionId, ip: req?.ip || '', userAgent, ...UserAgentUtil.parse(userAgent),
              createdAt: now, lastActiveAt: now, refreshTokenHash: refresh.hash,
            }],
            $position: 0,
            $slice: MAX_SESSIONS,
          },
        },
      },
      { returnDocument: 'after' },
    );
    user.lastLoginAt = now;
    return {
      tokens: { accessToken: this.signAccessToken(user, sessionId), refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt },
      sessionCount: updated?.sessions?.length || 1,
    };
  }

  publicUser(user: UserDocument) {
    return { id: user._id, name: user.name, email: user.email, roles: user.roles, avatar: user.avatar, bio: user.bio, lastLoginAt: user.lastLoginAt };
  }

  private async endSession(userId: string, sessionId: string) {
    if (!Types.ObjectId.isValid(userId)) return;
    await this.userModel.updateOne({ _id: userId }, { $pull: { sessions: { sessionId } } });
  }

  private refreshSecret(): string {
    const secret = this.configService.get<string>('jwt.refreshSecret');
    if (!secret) throw new Error('JWT_REFRESH_SECRET is not configured.');
    return secret;
  }

  private signAccessToken(user: UserDocument, sid: string) {
    return this.jwtService.sign({ sub: String(user._id), email: user.email, roles: user.roles, sid });
  }

  /** The choice travels in the token, so it still holds after each refresh. */
  private signRefreshToken(userId: string, sid: string, remember: boolean) {
    const token = this.jwtService.sign({ sub: userId, sid, jti: randomUUID(), ...(remember ? {} : { remember }) }, {
      secret: this.refreshSecret(),
      expiresIn: (this.configService.get<string>('jwt.refreshExpiresIn') || '7d') as any,
    });
    const { exp } = this.jwtService.decode<{ exp: number }>(token);
    return { token, hash: sha256(token), expiresAt: remember ? new Date(exp * 1000) : undefined };
  }

  private signVerificationToken(email: string, tempUserId: string) {
    return this.jwtService.sign({ email, tempUserId, type: 'email_verification', jti: randomUUID() }, { expiresIn: '3m' });
  }

  private verifyActionToken(token: string, type: string, message: string): any {
    let decoded: any;
    try {
      decoded = this.jwtService.verify(token);
    } catch {
      throw new BadRequestException(message);
    }
    if (decoded?.type !== type) throw new BadRequestException(message);
    return decoded;
  }

  /** Emails are sent in the background. Codes reach the log only outside production. */
  private deliverOtp(email: string, otp: string, delivery: Promise<unknown>) {
    if (this.configService.get<string>('app.nodeEnv') === 'development') {
      this.logger.log(`🔑 [DEV OTP] ${email} -> ${otp}`);
    }
    delivery.catch((err) => this.logger.error(`Verification email failed: ${err.message}`));
  }

  private audit(user: UserDocument, action: string, resource: string, req?: any, details?: string) {
    void this.auditLog.log({
      userId: String(user._id), action, resource, details,
      ipAddress: req?.ip || 'unknown', userAgent: req?.headers?.['user-agent'],
    });
  }
}
