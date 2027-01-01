import { createHash, timingSafeEqual } from 'crypto';

/** Compares secrets in constant time, so response times do not reveal how much of a guess was right. */
export const sameText = (a: string, b: string): boolean => {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
};
