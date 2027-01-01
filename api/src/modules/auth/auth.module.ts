import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { User, UserSchema } from '../users/schemas/user.schema';
import { TempUser, TempUserSchema } from './schemas/temp-user.schema';
import { PasswordReset, PasswordResetSchema } from './schemas/password-reset.schema';
import { SocialLoginService } from './social-login.service';
import { SettingsModule } from '../settings/settings.module';
import { MailModule } from '../mail/mail.module';

import { AuditLogModule } from '../audit-log/audit-log.module';

@Module({
  imports: [
    AuditLogModule,
    SettingsModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: TempUser.name, schema: TempUserSchema },
      { name: PasswordReset.name, schema: PasswordResetSchema },
    ]),
    MailModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('jwt.secret'),
        verifyOptions: { algorithms: ['HS256'] },
        signOptions: {
          expiresIn: (configService.get<string>('jwt.expiresIn') || '1d') as any,
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, SocialLoginService, JwtStrategy],
  exports: [AuthService],
})
export class AuthModule { }
