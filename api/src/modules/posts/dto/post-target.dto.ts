import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsArray, ArrayMaxSize, IsObject, IsUrl, MaxLength } from 'class-validator';
import { MaxJsonSize } from '../../../common/decorators/max-json-size.decorator';
import { SocialPlatform } from '../../social-accounts/schemas/social-account.schema';

export class PostTargetDto {
  @ApiProperty({ example: '66a123456789abcdef123456', description: 'SocialAccount MongoDB ID' })
  @IsString()
  @IsNotEmpty()
  accountId: string;

  @ApiProperty({ enum: SocialPlatform, example: SocialPlatform.FACEBOOK })
  @IsEnum(SocialPlatform)
  platform: SocialPlatform;

  @ApiPropertyOptional({ example: 'Custom tailored caption for Facebook...' })
  @IsString()
  @MaxLength(63206)
  @IsOptional()
  platformContent?: string;

  @ApiPropertyOptional({ example: ['https://cdn.creatorstack.com/media/custom-ig-cover.jpg'] })
  @IsArray()
  @ArrayMaxSize(10, { message: 'A post can include up to 10 media files.' })
  @IsUrl({ protocols: ['https'], require_protocol: true }, { each: true, message: 'Each media item must be an uploaded https URL.' })
  @IsOptional()
  mediaOverrides?: string[];

  @ApiPropertyOptional({ example: { isReel: true, title: 'Launch Video' } })
  @IsObject()
  @MaxJsonSize(10_000)
  @IsOptional()
  options?: Record<string, any>;
}
