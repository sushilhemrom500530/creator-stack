import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** What the platform sent back to the callback address. */
export class CompleteOAuthDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  state: string;
}
