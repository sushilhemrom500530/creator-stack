import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsMongoId, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const trim = Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class ConnectWhatsAppDto {
  @ApiProperty()
  @IsMongoId()
  workspaceId: string;

  @ApiProperty({ description: 'Phone number ID from WhatsApp Manager (not the phone number itself)' })
  @trim
  @Matches(/^\d{5,25}$/, { message: 'The phone number ID contains only digits. Copy it from WhatsApp Manager; it is not the phone number itself.' })
  phoneNumberId: string;

  @ApiProperty({ description: 'WhatsApp Business Account ID' })
  @trim
  @Matches(/^\d{5,25}$/, { message: 'The WhatsApp Business Account ID contains only digits.' })
  businessAccountId: string;

  @ApiProperty({ description: 'Permanent access token of a system user' })
  @trim
  @IsString()
  @IsNotEmpty({ message: 'Enter the access token.' })
  @MaxLength(1000)
  accessToken: string;
}

export class SendTemplateDto {
  @ApiPropertyOptional({ description: 'Continue this conversation' })
  @IsOptional()
  @IsMongoId()
  conversationId?: string;

  @ApiPropertyOptional({ example: '+1 555 010 9999', description: 'Or write to this number, including the country code' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  to?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  name: string;

  @ApiProperty({ example: 'en_US' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  language: string;

  @ApiPropertyOptional({ description: 'Values for the header placeholders, in order' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  header?: string[];

  @ApiPropertyOptional({ description: 'Values for the body placeholders, in order' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(1000, { each: true })
  body?: string[];
}
