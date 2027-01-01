import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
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

export class UpdatePostDto {
  @ApiPropertyOptional({ example: 'Updated base content description...' })
  @IsString()
  @MaxLength(63206)
  @IsOptional()
  baseContent?: string;

  @ApiPropertyOptional({ example: ['https://cdn.creatorstack.com/media/updated.jpg'] })
  @IsArray()
  @ArrayMaxSize(10, { message: 'A post can include up to 10 media files.' })
  @IsUrl({ protocols: ['https'], require_protocol: true }, { each: true, message: 'Each media item must be an uploaded https URL.' })
  @IsOptional()
  mediaUrls?: string[];

  @ApiPropertyOptional({ type: [PostTargetDto] })
  @IsArray()
  @ArrayMaxSize(50, { message: 'A post can go to up to 50 accounts.' })
  @ValidateNested({ each: true })
  @Type(() => PostTargetDto)
  @IsOptional()
  targets?: PostTargetDto[];

  @ApiPropertyOptional({ enum: PostStatus })
  @IsEnum(PostStatus)
  @IsOptional()
  status?: PostStatus;

  @ApiPropertyOptional({ example: '2026-08-22T18:00:00.000Z' })
  @IsDateString()
  @IsOptional()
  scheduledAt?: string;

  @ApiPropertyOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional()
  @IsObject()
  @MaxJsonSize(20_000)
  @IsOptional()
  metadata?: Record<string, any>;
}
