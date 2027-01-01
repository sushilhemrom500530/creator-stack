import * as crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit IV recommended for GCM
const AUTH_TAG_LENGTH = 16; // 128-bit auth tag

/**
 * 32-byte keys, newest first. ENCRYPTION_KEY_PREVIOUS keeps stored tokens readable after the key was changed;
 * each token moves to the new key the next time it is renewed or reconnected.
 */
function getEncryptionKeys(): Buffer[] {
  const secrets = [process.env.ENCRYPTION_KEY || process.env.JWT_SECRET, process.env.ENCRYPTION_KEY_PREVIOUS].filter((secret): secret is string => !!secret);
  if (!secrets.length) throw new Error('ENCRYPTION_KEY is not configured.');
  return secrets.map((secret) => crypto.createHash('sha256').update(secret).digest());
}

/**
 * Encrypts a plaintext string using AES-256-GCM.
 * Output format: iv:ciphertext:authTag (all hex encoded)
 */
export function encryptToken(plainText: string): string {
  if (!plainText) return '';

  const [key] = getEncryptionKeys();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const authTag = cipher.getAuthTag().toString('hex');

  return `${iv.toString('hex')}:${encrypted}:${authTag}`;
}

/**
 * Decrypts an AES-256-GCM encrypted string (format: iv:ciphertext:authTag).
 */
export function decryptToken(cipherPayload: string): string {
  if (!cipherPayload) return '';

  const parts = cipherPayload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token payload format');
  }

  const [ivHex, encryptedHex, authTagHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  // A shortened tag would be far easier to forge.
  if (authTag.length !== AUTH_TAG_LENGTH) throw new Error('Invalid encrypted token payload format');

  let failure: unknown;
  for (const key of getEncryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
      decipher.setAuthTag(authTag);
      return decipher.update(encryptedHex, 'hex', 'utf8') + decipher.final('utf8');
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}
