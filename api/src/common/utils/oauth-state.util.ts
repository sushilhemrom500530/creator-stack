import { BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';

export interface OAuthStatePayload {
  userId: string;
  workspaceId: string;
  platform: string;
  frontendUrl?: string;
  /** `popup`: the flow runs in a popup window and must land on the frontend's /oauth/complete page. */
  display?: 'popup' | 'page';
  nonce: string;
  timestamp: number;
}

const STATE_TTL_MS = 15 * 60 * 1000; // 15 minutes validity

function getStateSecret(): string {
  const secret = process.env.COOKIE_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('COOKIE_SECRET is not configured.');
  return secret;
}

/**
 * Generates a signed, URL-safe base64 OAuth state token to protect against CSRF attacks.
 */
export function generateOAuthState(payload: Omit<OAuthStatePayload, 'nonce' | 'timestamp'>): string {
  const fullPayload: OAuthStatePayload = {
    ...payload,
    nonce: crypto.randomBytes(8).toString('hex'),
    timestamp: Date.now(),
  };

  const jsonStr = JSON.stringify(fullPayload);
  const dataB64 = Buffer.from(jsonStr, 'utf8').toString('base64url');

  const signature = crypto
    .createHmac('sha256', getStateSecret())
    .update(dataB64)
    .digest('base64url');

  return `${dataB64}.${signature}`;
}

/**
 * Validates and decodes an OAuth state token.
 * Throws an error if expired or if the signature does not match.
 */
export function validateOAuthState(state: string): OAuthStatePayload {
  if (!state || typeof state !== 'string') {
    throw new BadRequestException('OAuth state parameter is missing or invalid.');
  }

  const parts = state.split('.');
  if (parts.length !== 2) {
    throw new BadRequestException('Malformed OAuth state format.');
  }

  const [dataB64, signature] = parts;
  const expectedSignature = crypto
    .createHmac('sha256', getStateSecret())
    .update(dataB64)
    .digest('base64url');

  const given = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new BadRequestException('OAuth state verification failed: Invalid cryptographic signature.');
  }

  const jsonStr = Buffer.from(dataB64, 'base64url').toString('utf8');
  const payload: OAuthStatePayload = JSON.parse(jsonStr);

  // Check TTL (15 minutes)
  if (Date.now() - payload.timestamp > STATE_TTL_MS) {
    throw new BadRequestException('OAuth state has expired. Please initiate the connection again.');
  }

  return payload;
}
