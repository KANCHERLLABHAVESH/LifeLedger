/**
 * Shared-secret checks for server-to-server Edge Function calls (cron, admin bootstrap).
 * Dependency-free so Deno Edge Functions and Jest can both import it.
 */

/** Longest secret accepted from a request header; anything longer is rejected before comparing. */
export const MAX_PRESENTED_SECRET_BYTES = 4096;

/**
 * Constant-time comparison. The work done depends only on the longer input's length, never on where
 * (or whether) the inputs differ, and a length mismatch does not return early.
 */
export function constantTimeEquals(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;
  for (let index = 0; index < length; index += 1) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

/**
 * True only when a non-empty configured secret exactly matches the presented header value.
 * Missing, empty, oversized or non-string values are rejected. Never logs or returns either value.
 */
export function verifySharedSecret(presented: unknown, expected: unknown): boolean {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  if (!presented || !expected) return false;
  if (new TextEncoder().encode(presented).length > MAX_PRESENTED_SECRET_BYTES) return false;
  return constantTimeEquals(presented, expected);
}
