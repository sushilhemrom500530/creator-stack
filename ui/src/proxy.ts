import { NextResponse, type NextRequest } from 'next/server';

const development = process.env.NODE_ENV === 'development';
const originOf = (url?: string) => { try { return url ? new URL(url).origin : ''; } catch { return ''; } };

/**
 * Only scripts carrying this page's one-time nonce run, so text that someone manages to inject stays text.
 * Styles may be inline because Ant Design writes them while rendering.
 */
function contentSecurityPolicy(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' https: data: blob:",
    "media-src 'self' https: blob:",
    // The API, and the media library for "share on Facebook".
    `connect-src ${["'self'", originOf(process.env.NEXT_PUBLIC_API_URL), 'https://res.cloudinary.com', originOf(process.env.NEXT_PUBLIC_MEDIA_URL), development ? 'ws:' : ''].filter(Boolean).join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Sends people to the right place before a page renders. The cookie is only a hint and can be
 * edited, so the dashboard layout checks the account with the API and the API guards all data.
 */
function redirectFor(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const admin = /^\/admin(\/|$)/.test(pathname);
  if (!admin && !/^\/user(\/|$)/.test(pathname)) return null;

  const role = request.cookies.get('cs_role')?.value;
  if (!role) {
    const login = new URL('/auth/login', request.url);
    login.searchParams.set('redirect', pathname + search);
    return NextResponse.redirect(login);
  }
  return admin && role !== 'admin' ? NextResponse.redirect(new URL('/user/dashboard', request.url)) : null;
}

export function proxy(request: NextRequest) {
  const redirect = redirectFor(request);
  if (redirect) return redirect;

  const policy = contentSecurityPolicy(Buffer.from(crypto.randomUUID()).toString('base64'));
  // Next.js reads the nonce from the request header and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

/** Every page, but not files: those are never run as a page. */
export const config = { matcher: ['/((?!_next/static|_next/image|.*\\.(?:ico|png|jpe?g|svg|webp|gif|mp4|woff2?|txt|xml)$).*)'] };
