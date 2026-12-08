import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Host/admin passphrase hashing (decided 2026-12-08). Format:
 *   scrypt$<N>$<r>$<p>$<saltBase64>$<hashBase64>
 * The passphrase itself is never stored or logged; only this hash goes into the environment.
 */

const DEFAULTS = { N: 16384, r: 8, p: 1, keyLength: 64, saltLength: 16 };

function scrypt(passphrase: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(passphrase, salt, keyLength, { ...options, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassphrase(passphrase: string): Promise<string> {
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('The passphrase must have at least 12 characters');
  const salt = randomBytes(DEFAULTS.saltLength);
  const key = await scrypt(passphrase, salt, DEFAULTS.keyLength, { N: DEFAULTS.N, r: DEFAULTS.r, p: DEFAULTS.p });
  return ['scrypt', DEFAULTS.N, DEFAULTS.r, DEFAULTS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Constant-time comparison against a stored hash. Malformed input simply fails. */
export async function verifyPassphrase(passphrase: unknown, stored: string | undefined): Promise<boolean> {
  if (typeof passphrase !== 'string' || !passphrase || passphrase.length > 1024 || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4]!, 'base64');
  const expected = Buffer.from(parts[5]!, 'base64');
  if (!N || !r || !p || !salt.length || !expected.length) return false;
  const actual = await scrypt(passphrase, salt, expected.length, { N, r, p });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
