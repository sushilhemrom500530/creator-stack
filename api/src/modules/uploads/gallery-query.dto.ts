import { Type } from 'class-transformer';
import { IsIn, IsInt, IsMongoId, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class GalleryQueryDto {
  @IsMongoId() workspaceId: string;
  @IsOptional() @IsMongoId() accountId?: string;
  @IsOptional() @IsIn(['facebook', 'instagram', 'threads', 'linkedin', 'x', 'tiktok', 'pinterest', 'youtube']) platform?: string;
  @IsOptional() @IsIn(['all', 'image', 'video', 'raw']) resourceType?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 24;
}
