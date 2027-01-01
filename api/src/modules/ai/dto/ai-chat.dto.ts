import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AiChatDto {
  @ApiProperty({ example: '66a123456789abcdef123456' })
  @IsMongoId()
  workspaceId: string;

  @ApiProperty({ example: 'Give me 3 innovative campaign ideas for Black Friday on Instagram Reels.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  message: string;
}
