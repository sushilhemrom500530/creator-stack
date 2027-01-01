import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsMongoId, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PostStatus } from '../posts/schemas/post.schema';
import { SocialAccountStatus, SocialPlatform } from '../social-accounts/schemas/social-account.schema';

export class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
export class ListWorkspacesDto extends PageDto {
  @IsOptional() @IsIn(['active', 'deleted']) status?: 'active' | 'deleted';
}
export class ListAccountsDto extends PageDto {
  @IsOptional() @IsEnum(SocialPlatform) platform?: SocialPlatform;
  @IsOptional() @IsEnum(SocialAccountStatus) status?: SocialAccountStatus;
}
export class ListPostsDto extends PageDto {
  @IsOptional() @IsEnum(SocialPlatform) platform?: SocialPlatform;
  @IsOptional() @IsEnum(PostStatus) status?: PostStatus;
  @IsOptional() @IsMongoId() workspaceId?: string;
}
export class ListSubscribersDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(30) status?: string;
  @IsOptional() @IsMongoId() planId?: string;
}
export class ListTransactionsDto extends PageDto {
  @IsOptional() @IsIn(['paid', 'failed']) status?: 'paid' | 'failed';
}
export class PeriodDto {
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90]) days?: 7 | 30 | 90;
}
export class UpdateWorkspaceStatusDto {
  @IsBoolean() isDeleted: boolean;
}
