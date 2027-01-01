import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class GenerateHooksDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsMongoId()
  workspaceId: string;

  @ApiProperty({ example: 'How to scale a remote development team from 1 to 20 engineers without burning out' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  topic: string;

  @ApiPropertyOptional({ example: 'founders and tech leaders' })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  targetAudience?: string;
}
