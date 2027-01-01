/**
 * The signed-in session in the browser. The short-lived access token lives in localStorage; the
 * refresh token is an HttpOnly cookie this code cannot read. The role cookie only lets the Next.js
 * proxy pick the right page: every real permission check happens in the API.
 */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  roles: string[];
  avatar?: string;
  bio?: string;
}

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL;
const ROLE_COOKIE = 'cs_role';
/** Set when this sign-in should end with the browser. */
const BROWSER_ONLY = 'cs_browser_only';
const TOKEN_KEYS = ['token', 'accessToken', 'auth_token', 'access_token', 'jwt'];
/** Text handed from the AI assistant to the post composer. */
export const COMPOSER_DRAFT = 'creator_composer_draft';
export const SESSION_CHANGED = 'cs-session-changed';

export const isAdminUser = (user?: { roles?: string[] } | null) => !!user?.roles?.some((role) => role === 'admin' || role === 'super_admin');
export const homePathFor = (user?: { roles?: string[] } | null) => (isAdminUser(user) ? '/admin/dashboard' : '/user/dashboard');

/** Only dashboard pages are followed after login. The address is resolved first, because `/user/..//evil.example` also starts well. */
export function safeRedirect(path: string | null | undefined, fallback: string): string {
  if (!path || typeof window === 'undefined') return fallback;
  try {
    const url = new URL(path, window.location.origin);
    return url.origin === window.location.origin && /^\/(user|admin)(\/|$)/.test(url.pathname) ? url.pathname + url.search : fallback;
  } catch { return fallback; }
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('token');
}

export function getStoredUser(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
}

/** Without `maxAge` the browser drops the cookie when it closes. */
function writeRoleCookie(value: string, maxAge?: number) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${ROLE_COOKIE}=${value}; path=/;${maxAge === undefined ? '' : ` max-age=${maxAge};`} SameSite=Lax${secure}`;
}

export function saveUser(user: SessionUser) {
  localStorage.setItem('user', JSON.stringify(user));
  writeRoleCookie(isAdminUser(user) ? 'admin' : 'user', localStorage.getItem(BROWSER_ONLY) ? undefined : 30 * 24 * 60 * 60);
  window.dispatchEvent(new Event(SESSION_CHANGED));
}

export function saveSession(accessToken: string, user: SessionUser, remember = true) {
  // A different person signing in on this browser must not inherit the last one's workspace.
  if (getStoredUser()?.id !== user.id) clearSession();
  localStorage.setItem('token', accessToken);
  if (remember) localStorage.removeItem(BROWSER_ONLY);
  else localStorage.setItem(BROWSER_ONLY, '1');
  saveUser(user);
}

export function clearSession() {
  if (typeof window === 'undefined') return;
  [...TOKEN_KEYS, BROWSER_ONLY, 'user', 'active_workspace_id', 'activeWorkspaceId'].forEach((key) => localStorage.removeItem(key));
  sessionStorage.removeItem(COMPOSER_DRAFT);
  writeRoleCookie('', 0);
  ['accessToken', 'auth_token', 'access_token'].forEach((name) => { document.cookie = `${name}=; path=/; max-age=0`; });
}

/** Removes what a browser-only sign-in left behind after the browser was closed. */
export function clearEndedSession() {
  if (localStorage.getItem(BROWSER_ONLY) && !document.cookie.split('; ').some((c) => c.startsWith(`${ROLE_COOKIE}=`))) clearSession();
}

export function redirectToLogin() {
  if (typeof window === 'undefined' || window.location.pathname.startsWith('/auth')) return;
  clearSession();
  const here = window.location.pathname + window.location.search;
  window.location.href = `/auth/login?expired=true&redirect=${encodeURIComponent(here)}`;
}

function expiresSoon(token: string): boolean {
  try {
    const { exp } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof exp === 'number' && exp * 1000 - Date.now() < 30_000;
  } catch { return false; }
}

const UNREACHABLE = 'Could not reach the server. Please try again.';
/** Every tab waits for the one that is refreshing, so a request that never ends would block them all. */
const REFRESH_TIMEOUT_MS = 15_000;

let refreshing: Promise<string | null> | null = null;

async function requestNewToken(staleToken: string | null): Promise<string | null> {
  // Another tab may have refreshed while this one waited for the lock.
  const current = getAuthToken();
  if (current && current !== staleToken) return current;
  const response = await fetch(`${API_BASE_URL}/auth/refresh`, { method: 'POST', credentials: 'include', signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) })
    .catch(() => { throw new Error(UNREACHABLE); });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(UNREACHABLE);
  const token: string | undefined = (await response.json())?.data?.accessToken;
  // Signing out while the request was in flight wins.
  if (!token || !getStoredUser()) return null;
  localStorage.setItem('token', token);
  return token;
}

/** Gets a new access token; concurrent callers and tabs share one request. Null means signed out. */
export function refreshAccessToken(staleToken: string | null): Promise<string | null> {
  if (!refreshing) {
    const run = async (): Promise<string | null> => (navigator.locks
      ? await navigator.locks.request('cs-token-refresh', () => requestNewToken(staleToken))
      : requestNewToken(staleToken));
    refreshing = run().finally(() => { refreshing = null; });
  }
  return refreshing;
}

/** A token that is good for at least a few more seconds. Falls back to the current one if refreshing fails. */
export async function getFreshToken(): Promise<string | null> {
  const token = getAuthToken();
  if (!token || !expiresSoon(token)) return token;
  return (await refreshAccessToken(token).catch(() => token)) ?? token;
}
