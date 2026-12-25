import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/** scrypt cost parameters: N (CPU/memory cost), r (block size), p (parallelism). */
export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/**
 * Production cost: one of the OWASP Password Storage Cheat Sheet options
 * (N=2^15, r=8, p=3). About 32 MiB of memory per hash; p raises CPU time only.
 */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 15, r: 8, p: 3 };

const SALT_BYTES = 16;
const KEY_BYTES = 32;
const PREFIX = "scrypt";

function deriveKey(
  password: string,
  salt: Buffer,
  { N, r, p }: ScryptParams,
): Promise<Buffer> {
  // scrypt needs about 128 * N * r bytes (p does not add to it). Node's 32 MiB
  // default maxmem is too small for N=2^15, r=8, so allow twice the need.
  const maxmem = 256 * N * r;
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N, r, p, maxmem }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/**
 * Hashes a password with a random salt.
 * Format: `scrypt$N$r$p$<salt base64url>$<key base64url>`.
 */
export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, params);
  return [
    PREFIX,
    params.N,
    params.r,
    params.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

/**
 * Checks a password against a stored hash with a constant-time comparison.
 * Uses the parameters stored with the hash. Returns false for a malformed hash.
 */
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (!N || !r || !p) return false;
  const salt = Buffer.from(parts[4] ?? "", "base64url");
  const expected = Buffer.from(parts[5] ?? "", "base64url");
  if (expected.length !== KEY_BYTES) return false;
  const actual = await deriveKey(password, salt, { N, r, p });
  return timingSafeEqual(actual, expected);
}

/**
 * Spends the same hashing work as a real verification and always fails.
 * Used for unknown usernames, so response time does not reveal them.
 */
export async function verifyDummyPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<false> {
  await deriveKey(password, randomBytes(SALT_BYTES), params);
  return false;
}
