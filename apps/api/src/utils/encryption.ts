import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new Error('ENCRYPTION_KEY environment variable is required for AES-256-GCM operations');
  }
  // Accept hex-encoded 32-byte key or raw 32-byte key
  const buf = key.length === 64 ? Buffer.from(key, 'hex') : Buffer.from(key);
  if (buf.length !== 32) {
    throw new Error(`ENCRYPTION_KEY must be 32 bytes (got ${buf.length}). Use a 64-char hex string or raw 32 bytes.`);
  }
  return buf;
}

export interface EncryptedData {
  encrypted: string;  // base64 ciphertext
  nonce: string;      // base64 IV
  tag: string;        // base64 auth tag
}

export function encrypt(plaintext: string): EncryptedData {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plaintext, 'utf8', 'base64');
  encrypted += cipher.final('base64');

  return {
    encrypted,
    nonce: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function decrypt(data: EncryptedData): string {
  const key = getEncryptionKey();
  const iv = Buffer.from(data.nonce, 'base64');
  const tag = Buffer.from(data.tag, 'base64');

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  let plaintext = decipher.update(data.encrypted, 'base64', 'utf8');
  plaintext += decipher.final('utf8');

  return plaintext;
}