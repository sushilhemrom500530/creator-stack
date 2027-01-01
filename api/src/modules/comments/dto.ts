import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class ListCommentPostsDto {
  @IsMongoId()
  workspaceId: string;

  @IsOptional()
  @IsMongoId()
  accountId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

/** The published post a comment belongs to. */
export class CommentTargetDto {
  @IsMongoId()
  postId: string;

  @IsMongoId()
  accountId: string;
}

export class ListCommentsDto extends CommentTargetDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  after?: string;
}

export class ReplyCommentDto extends CommentTargetDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Write a reply first.' })
  @MaxLength(8000)
  text: string;
}

export class HideCommentDto extends CommentTargetDto {
  @IsBoolean()
  hidden: boolean;
}

/** Becomes part of the address of a platform request, so nothing else may get through. */
export class CommentIdParam {
  @Matches(/^[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9_-]{27}$/, { message: 'Invalid comment.' })
  commentId: string;
}
