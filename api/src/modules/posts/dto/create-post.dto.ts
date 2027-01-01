import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PostStatus } from '../schemas/post.schema';
import { MaxJsonSize } from '../../../common/decorators/max-json-size.decorator';
import { PostTargetDto } from './post-target.dto';

export class CreatePostDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsString()
  @IsNotEmpty()
  workspaceId: string;

  @ApiProperty({ example: 'Excited to announce our new SocialFlow AI platform launch! 🚀' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(63206)
  baseContent: string;

  @ApiPropertyOptional({ example: ['https://cdn.creatorstack.com/media/banner.jpg'] })
  @IsArray()
  @ArrayMaxSize(10, { message: 'A post can include up to 10 media files.' })
  @IsUrl({ protocols: ['https'], require_protocol: true }, { each: true, message: 'Each media item must be an uploaded https URL.' })
  @IsOptional()
  mediaUrls?: string[];

  @ApiProperty({ type: [PostTargetDto] })
  @IsArray()
  @ArrayMaxSize(50, { message: 'A post can go to up to 50 accounts.' })
  @ValidateNested({ each: true })
  @Type(() => PostTargetDto)
  targets: PostTargetDto[];

  @ApiPropertyOptional({ enum: PostStatus, default: PostStatus.DRAFT })
  @IsEnum(PostStatus)
  @IsOptional()
  status?: PostStatus;

  @ApiPropertyOptional({ example: '2026-08-20T14:30:00.000Z' })
  @IsDateString()
  @IsOptional()
  scheduledAt?: string;

  @ApiPropertyOptional({ example: ['launch', 'product', 'startup'] })
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional({ example: true, description: 'Immediately dispatch post to publishing queue' })
  @IsBoolean()
  @IsOptional()
  publishNow?: boolean;

  @ApiPropertyOptional()
  @IsObject()
  @MaxJsonSize(20_000)
  @IsOptional()
  metadata?: Record<string, any>;
}
