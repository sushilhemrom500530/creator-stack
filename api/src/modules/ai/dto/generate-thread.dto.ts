import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, Max, Min, MaxLength } from 'class-validator';

export class GenerateThreadDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsMongoId()
  workspaceId: string;

  @ApiProperty({ example: 'The 7 non-obvious lessons learned building a $1M ARR bootstrap business' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  topic: string;

  @ApiPropertyOptional({ example: 5, default: 5 })
  @IsInt()
  @Min(3)
  @Max(10)
  @IsOptional()
  tweetsCount?: number;
}
