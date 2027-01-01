import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class SyncInboxDto {
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  after?: string;

  @IsOptional()
  @IsBoolean()
  includeHistory?: boolean;
}

export class ListConversationsDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsString()
  @IsNotEmpty()
  workspaceId: string;

  @ApiPropertyOptional({ description: 'Filter by connected social account id' })
  @IsString()
  @IsOptional()
  accountId?: string;

  @ApiPropertyOptional({ description: 'Search by participant name or last message' })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Only conversations with unread messages', enum: ['true', 'false'] })
  @IsIn(['true', 'false'])
  @IsOptional()
  unread?: string;

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ default: 30 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit?: number;
}

export class ListMessagesDto {
  @ApiPropertyOptional({ description: 'Return messages sent before this ISO date (for loading older history)' })
  @IsDateString()
  @IsOptional()
  before?: string;

  @IsOptional()
  @IsMongoId()
  beforeId?: string;

  @ApiPropertyOptional({ default: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  limit?: number;
}

/** The longest any channel takes (WhatsApp); each channel's own limit is checked when sending. */
export const MAX_TEXT_LENGTH = 4096;

/** Messenger sends text and files as separate messages, so a request carries exactly one of the two. */
export class SendMessageDto {
  @ApiPropertyOptional({ example: 'Thanks for reaching out! How can we help?' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_TEXT_LENGTH)
  text?: string;

  @ApiPropertyOptional({ description: 'Id of a file in the workspace media library' })
  @IsOptional()
  @IsMongoId()
  mediaId?: string;
}

export class TypingDto {
  @ApiProperty({ description: 'true while the user is writing a reply' })
  @IsBoolean()
  typing: boolean;
}
