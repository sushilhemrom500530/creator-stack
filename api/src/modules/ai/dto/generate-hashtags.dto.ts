import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, Max, Min, MaxLength } from 'class-validator';

export class GenerateHashtagsDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsMongoId()
  workspaceId: string;

  @ApiProperty({ example: 'SaaS marketing, creator economy, AI tools' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  keyword: string;

  @ApiPropertyOptional({ example: 10, default: 10 })
  @IsInt()
  @Min(3)
  @Max(30)
  @IsOptional()
  count?: number;
}
