import { Matches } from 'class-validator';

export class SocialLoginCodeDto {
  @Matches(/^[a-f0-9]{64}$/)
  code: string;

  @Matches(/^[a-f0-9]{32,64}$/)
  nonce: string;
}
