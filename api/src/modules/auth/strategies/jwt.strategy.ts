import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../../users/schemas/user.schema';
import { SettingsService } from '../../settings/settings.service';
import { Role } from '../../../common/enums/role.enum';
import { Status } from '../../../common/enums/status.enum';

export interface JwtPayload {
  sub: string;
  sid: string;
  email: string;
  roles?: string[];
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly settings: SettingsService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      algorithms: ['HS256'],
      secretOrKey: configService.getOrThrow<string>('jwt.secret'),
    });
  }

  /**
   * A valid signature is not enough: the session must still exist and the account must be active,
   * so logout, suspension and role changes take effect on the next request.
   */
  async validate(payload: JwtPayload) {
    const user = payload?.sid && Types.ObjectId.isValid(payload.sub)
      ? await this.users
        .findOne({ _id: payload.sub, 'sessions.sessionId': payload.sid, isDeleted: { $ne: true }, status: Status.ACTIVE })
        .select('email roles').lean().exec()
      : null;
    if (!user) throw new UnauthorizedException('Your session has ended. Please log in again.');
    const isStaff = user.roles.some((role) => role === Role.ADMIN || role === Role.SUPER_ADMIN);
    if (!isStaff && (await this.settings.getSettings()).maintenanceMode) {
      throw new ServiceUnavailableException('CreatorStack is down for maintenance. Please try again soon.');
    }
    return { sub: payload.sub, id: payload.sub, sid: payload.sid, email: user.email, roles: user.roles, exp: payload.exp };
  }
}
