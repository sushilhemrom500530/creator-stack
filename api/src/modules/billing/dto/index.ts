import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO4217CurrencyCode, IsMongoId, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PartialType } from '@nestjs/swagger';

export class CheckoutDto {
  @IsMongoId() planId: string;
  @IsIn(['month', 'year']) interval: 'month' | 'year';
}

export class GrantPlanDto {
  /** Empty removes the granted plan. */
  @ValidateIf((dto) => dto.planId !== null) @IsMongoId() planId: string | null;
}

const limit = (target: object, key: string) => {
  ValidateIf((dto) => dto[key] !== null)(target, key);
  IsInt()(target, key);
  Min(0)(target, key);
};

export class PlanLimitsDto {
  @limit workspaces: number | null;
  @limit socialAccounts: number | null;
  @limit membersPerWorkspace: number | null;
  @limit aiTokensPerMonth: number | null;
}

export class CreatePlanDto {
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsInt() @Min(0) @Max(99_999_999) monthlyPrice: number;
  @IsInt() @Min(0) @Max(99_999_999) yearlyPrice: number;
  @IsOptional() @IsISO4217CurrencyCode() currency?: string;
  @IsOptional() @IsInt() @Min(0) @Max(90) trialDays?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) features?: string[];
  @ValidateNested() @Type(() => PlanLimitsDto) @IsNotEmpty() limits: PlanLimitsDto;
  @IsOptional() @IsBoolean() isPopular?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class UpdatePlanDto extends PartialType(CreatePlanDto) {}
