import { BadRequestException } from '@nestjs/common';

const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
/** Same limit as the media library, so a file that could be uploaded can also be published. */
export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

interface PlatformErrorDetails {
  status?: number;
  code?: string;
  /** The stored token no longer works; the person has to reconnect. */
  requiresReauth?: boolean;
  /** A network problem, rate limit or platform outage: nothing is wrong with the connection itself. */
  transient?: boolean;
}

/** A failure reported by a social platform, already worded for the person using the app. */
export class PlatformError extends BadRequestException {
  readonly httpStatus?: number;
  readonly code?: string;
  readonly requiresReauth: boolean;
  readonly transient: boolean;

  constructor(message: string, details: PlatformErrorDetails = {}) {
    super(message);
    this.httpStatus = details.status;
    this.code = details.code;
    this.requiresReauth = details.requiresReauth ?? false;
    this.transient = details.transient ?? false;
  }
}

export interface PlatformResponse<T> {
  data: T;
  headers: Headers;
  status: number;
}

type Json = Record<string, any>;

/** Finds the readable part of the error shapes used by LinkedIn, X, Google, TikTok and Pinterest. */
function describeError(body: Json): { message?: string; code?: string } {
  const error = body?.error;
  const first = Array.isArray(body?.errors) ? body.errors[0] : undefined;
  const nested = typeof error === 'object' && error ? error : undefined;
  const code = nested?.errors?.[0]?.reason ?? nested?.code ?? (typeof error === 'string' ? error : undefined) ?? body?.code;
  const message = body?.error_description || nested?.message || first?.message || first?.detail || body?.detail || body?.message;
  return {
    message: typeof message === 'string' && message ? message.slice(0, 300) : undefined,
    code: code === undefined ? undefined : String(code),
  };
}

export function toPlatformError(platform: string, status: number, body: Json): PlatformError {
  const { message, code } = describeError(body);
  if (status === 401 || code === 'invalid_grant') {
    return new PlatformError(`Your ${platform} connection has expired or was removed. Reconnect it to continue.`, { status, code, requiresReauth: true });
  }
  if (status === 429) {
    return new PlatformError(`${platform} is limiting requests right now. Try again in a few minutes.`, { status, code, transient: true });
  }
  if (status >= 500) {
    return new PlatformError(`${platform} is having a problem right now. Try again in a few minutes.`, { status, code, transient: true });
  }
  return new PlatformError(message ? `${platform}: ${message}` : `${platform} rejected the request (${status}).`, { status, code });
}

/** One request to a platform. Never logs or returns the URL or headers, which can contain secrets. */
export async function platformRequest<T = Json>(platform: string, url: string, init: RequestInit = {}): Promise<PlatformResponse<T>> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    text = await response.text();
  } catch {
    throw new PlatformError(`${platform} did not respond. Check your ${platform} account before trying again.`, { transient: true });
  }
  let data: Json = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* Uploads and some gateway errors answer with plain text or XML. */
  }
  if (!response.ok) throw toPlatformError(platform, response.status, data);
  return { data: data as T, headers: response.headers, status: response.status };
}

export const jsonRequest = (token: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): RequestInit => ({
  method,
  headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const formRequest = (fields: Record<string, string>, basicAuth?: { id: string; secret: string }): RequestInit => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    ...(basicAuth ? { Authorization: `Basic ${Buffer.from(`${basicAuth.id}:${basicAuth.secret}`).toString('base64')}` } : {}),
  },
  body: new URLSearchParams(fields).toString(),
});

export const uploadRequest = (method: 'PUT' | 'POST', body: BodyInit, headers: Record<string, string> = {}): RequestInit => ({
  method, headers, body, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
});

const VIDEO_URL = /\.(mp4|mov|m4v|avi|webm)(\?.*)?$/i;
export const isVideoUrl = (url: string): boolean => VIDEO_URL.test(url) || /\/video\/upload\//i.test(url);

/** Hosts our own media library stores files on. */
function isLibraryHost(host: string): boolean {
  const { AWS_S3_BUCKET: bucket, AWS_REGION: region, AWS_S3_PUBLIC_URL: publicUrl } = process.env;
  return host === 'res.cloudinary.com'
    || (!!publicUrl && URL.canParse(publicUrl) && host === new URL(publicUrl).hostname)
    || (!!bucket && !!region && host === `${bucket}.s3.${region}.amazonaws.com`.toLowerCase());
}

export interface DownloadedMedia {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
}

/**
 * Loads a file from the media library so it can be sent to a platform that does not fetch URLs itself.
 * Only library hosts are allowed: a post must never make this server read an arbitrary or internal address.
 */
export async function downloadMedia(url: string): Promise<DownloadedMedia> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new PlatformError('A media file has an invalid address. Add it again from your computer.');
  }
  if (parsed.protocol !== 'https:' || !isLibraryHost(parsed.hostname)) {
    throw new PlatformError('Media must come from your media library. Upload the file, then try again.');
  }
  const tooLarge = () => new PlatformError('A media file is larger than 100 MB.');
  let response: Response;
  try {
    response = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  } catch {
    throw new PlatformError('A media file could not be loaded from your library. Try again.', { transient: true });
  }
  if (!response.ok || !response.body) throw new PlatformError('A media file is no longer available in your library.');
  if (Number(response.headers.get('content-length')) > MAX_MEDIA_BYTES) throw tooLarge();

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_MEDIA_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, contentType: response.headers.get('content-type')?.split(';')[0] || (isVideoUrl(url) ? 'video/mp4' : 'image/jpeg') };
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Repeats `check` until it returns a value. Platforms need seconds to minutes to process a video. */
export async function pollUntil<T>(
  check: () => Promise<T | undefined>,
  { everyMs = 3000, forMs = 150_000, timeoutMessage }: { everyMs?: number; forMs?: number; timeoutMessage: string },
): Promise<T> {
  const deadline = Date.now() + forMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() + everyMs > deadline) throw new PlatformError(timeoutMessage, { transient: true });
    await wait(everyMs);
  }
}

export const expiresAt = (seconds?: number): Date | undefined => (seconds ? new Date(Date.now() + seconds * 1000) : undefined);
