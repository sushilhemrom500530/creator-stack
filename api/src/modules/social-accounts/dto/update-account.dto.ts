import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';


export class UpdateAccountDto {
  @ApiPropertyOptional({ example: 'Updated Account Name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @IsOptional()
  accountName?: string;

  @ApiPropertyOptional({ example: true })
  @IsBoolean()
  @IsOptional()
  autoPublish?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsBoolean()
  @IsOptional()
  autoSyncAnalytics?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsBoolean()
  @IsOptional()
  notifyErrors?: boolean;

}
