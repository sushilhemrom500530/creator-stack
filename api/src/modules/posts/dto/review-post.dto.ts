import { Transform } from 'class-transformer';
import { IsBoolean, IsISO8601, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

class ReviewDto {
  /** The post's `updatedAt` as the reviewer saw it. */
  @IsISO8601()
  version: string;
}

export class ApprovePostDto extends ReviewDto {
  @IsOptional()
  @IsBoolean()
  publishNow?: boolean;
}

export class RejectPostDto extends ReviewDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tell the author what to change.' })
  @MaxLength(500)
  note: string;
}
