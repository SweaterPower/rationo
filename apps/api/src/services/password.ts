/**
 * Password hashing — scrypt from `node:crypto`.
 *
 * No new dependency (standing orders: a new npm package needs the owner), and
 * scrypt is memory-hard, which is the right shape for a self-hosted single-user
 * deployment. Hashes are stored self-describing so the parameters can change
 * later without guessing how an old hash was made:
 *
 *   scrypt$<N>$<r>$<p>$<salt-b64url>$<hash-b64url>
 *
 * Verification is constant-time (`timingSafeEqual`) and never throws on a
 * malformed stored value — it just returns `false`, so a corrupt row cannot
 * crash a login request.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';

/** Cost parameters. N must be a power of two; 2^15 keeps ~32 MiB per hash. */
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;
const SALT_BYTES = 16;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // `maxmem` has to be raised above the default 32 MiB or N=2^15 fails.
    scryptCb(
      password,
      salt,
      KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 128 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

/** Hashes a plaintext password into the self-describing storage format. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt);
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

/** Cheap guard so a caller can tell "no password set" from "wrong password". */
export function hasPasswordHash(stored: string | null | undefined): stored is string {
  return typeof stored === 'string' && stored.length > 0;
}

/** Checks a plaintext password against a stored hash. Never throws. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltRaw!, 'base64url');
    expected = Buffer.from(hashRaw!, 'base64url');
  } catch {
    return false;
  }
  if (expected.length === 0 || salt.length === 0) return false;

  const actual = await new Promise<Buffer | null>((resolve) => {
    scryptCb(password, salt, expected.length, { N, r, p, maxmem: 128 * 1024 * 1024 }, (err, key) =>
      err ? resolve(null) : resolve(key),
    );
  });
  if (!actual || actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
