import { createHmac, timingSafeEqual } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { CommentTargetDto } from './dto';

/**
 * Comment ids go to the browser signed for the post they were listed under. Platforms accept any id the
 * account controls, including whole posts, so an unsigned id could hide or delete something else.
 */
const sign = ({ postId, accountId }: CommentTargetDto, commentId: string) =>
  createHmac('sha256', `comment-key:${process.env.COOKIE_SECRET || process.env.JWT_SECRET}`).update(`${postId}:${accountId}:${commentId}`).digest('base64url').slice(0, 27);

export const toCommentKey = (target: CommentTargetDto, commentId: string) => `${commentId}.${sign(target, commentId)}`;

export function fromCommentKey(target: CommentTargetDto, key: string): string {
  const [commentId, signature = ''] = key.split('.');
  const expected = Buffer.from(sign(target, commentId));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new NotFoundException('Comment not found on this post. Reload the comments and try again.');
  return commentId;
}
