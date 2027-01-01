import type { CookieOptions } from 'express';

export const REFRESH_COOKIE = 'cs_refresh';

/**
 * Sent only to the auth endpoints. In production the UI and API may be on different sites,
 * which needs SameSite=None and therefore Secure.
 */
export function refreshCookieOptions(production: boolean, expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/api/v1/auth',
    ...(expires ? { expires } : {}),
  };
}
