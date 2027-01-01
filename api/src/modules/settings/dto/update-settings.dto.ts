import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateSettingsDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) siteName?: string;
  @ValidateIf((dto) => !!dto.supportEmail) @IsEmail() supportEmail?: string;
  @IsOptional() @IsString() @MaxLength(300) announcement?: string;
  @IsOptional() @IsBoolean() registrationsEnabled?: boolean;
  @IsOptional() @IsBoolean() aiEnabled?: boolean;
  @IsOptional() @IsBoolean() maintenanceMode?: boolean;
}
