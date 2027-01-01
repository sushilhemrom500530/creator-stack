import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme Media Brand' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(50)
  name: string;

  @ApiPropertyOptional({ example: 'acme-media' })
  @IsString()
  @IsOptional()
  @MaxLength(60)
  slug?: string;

  @ApiPropertyOptional({ example: 'Primary media workspace for Acme' })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/logo.png' })
  @ValidateIf((dto) => !!dto.logo)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  logo?: string;
}
