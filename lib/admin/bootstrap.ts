/**
 * Admin bootstrap rules shared by the `bootstrap-admin` Edge Function (Deno) and Jest.
 * Dependency-free on purpose: no Expo, React Native or Deno imports.
 *
 * Security rules enforced here:
 * - Disabled unless LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED is exactly "true" (and then it answers 404,
 *   indistinguishable from a missing function). Leave it unset in production except for the one
 *   approved run, then unset it again.
 * - Callers must present LIFELEDGER_ADMIN_BOOTSTRAP_SECRET (>= 32 chars), compared in constant time.
 * - The admin email comes only from server config (LIFELEDGER_ADMIN_EMAIL), never from the request.
 * - Never creates users or passwords; the database function only promotes an existing, confirmed account.
 * - Responses and logs never contain the email address, secrets or tokens.
 */

export const ADMIN_BOOTSTRAP_ENV = {
  enabled: 'LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED',
  secret: 'LIFELEDGER_ADMIN_BOOTSTRAP_SECRET',
  email: 'LIFELEDGER_ADMIN_EMAIL',
} as const;

export const ADMIN_BOOTSTRAP_SECRET_HEADER = 'x-lifeledger-bootstrap-secret';
export const MIN_BOOTSTRAP_SECRET_LENGTH = 32;

export const ADMIN_BOOTSTRAP_OUTCOMES = ['granted', 'already_admin', 'missing_user', 'email_unconfirmed', 'invalid_email'] as const;
export type AdminBootstrapOutcome = (typeof ADMIN_BOOTSTRAP_OUTCOMES)[number];

// Mirrors the database function's validation so bad config is rejected before any database call.
const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Trims and lower-cases an email; returns null when it is not a plausible single address. */
export function normalizeAdminEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > 320 || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

export type EnvReader = (name: string) => string | null | undefined;

export type AdminBootstrapConfig = { adminEmail: string; secret: string };
export type AdminBootstrapConfigResult =
  | { ok: true; config: AdminBootstrapConfig }
  | { ok: false; reason: 'disabled' | 'missing_secret' | 'weak_secret' | 'missing_email' | 'invalid_email' };

export function loadAdminBootstrapConfig(read: EnvReader): AdminBootstrapConfigResult {
  if (read(ADMIN_BOOTSTRAP_ENV.enabled)?.trim() !== 'true') return { ok: false, reason: 'disabled' };
  const secret = read(ADMIN_BOOTSTRAP_ENV.secret)?.trim() ?? '';
  if (!secret) return { ok: false, reason: 'missing_secret' };
  if (secret.length < MIN_BOOTSTRAP_SECRET_LENGTH) return { ok: false, reason: 'weak_secret' };
  const rawEmail = read(ADMIN_BOOTSTRAP_ENV.email)?.trim() ?? '';
  if (!rawEmail) return { ok: false, reason: 'missing_email' };
  const adminEmail = normalizeAdminEmail(rawEmail);
  if (!adminEmail) return { ok: false, reason: 'invalid_email' };
  return { ok: true, config: { adminEmail, secret } };
}

/** Constant-time string comparison; the loop length does not depend on where the inputs differ. */
export function constantTimeEquals(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;
  for (let index = 0; index < length; index += 1) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

/** Accepts only a well-formed database result; anything else is treated as a failure. */
export function interpretBootstrapResult(data: unknown): AdminBootstrapOutcome | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const status = (data as { status?: unknown }).status;
  return typeof status === 'string' && (ADMIN_BOOTSTRAP_OUTCOMES as readonly string[]).includes(status)
    ? (status as AdminBootstrapOutcome)
    : null;
}

export type BootstrapResponse = { status: number; body: { status?: AdminBootstrapOutcome; message?: string; error?: string } };

export function outcomeResponse(outcome: AdminBootstrapOutcome): BootstrapResponse {
  switch (outcome) {
    case 'granted':
      return { status: 200, body: { status: outcome, message: 'Admin role granted to the configured account.' } };
    case 'already_admin':
      return { status: 200, body: { status: outcome, message: 'The configured account is already an admin. Nothing changed.' } };
    case 'missing_user':
      return { status: 409, body: { status: outcome, message: 'No account is registered for the configured admin email. The admin must sign up first, then run the bootstrap again.' } };
    case 'email_unconfirmed':
      return { status: 409, body: { status: outcome, message: 'The configured account has not confirmed its email address. Confirm it, then run the bootstrap again.' } };
    case 'invalid_email':
      return { status: 500, body: { status: outcome, error: 'The configured admin email is invalid.' } };
  }
}

export type BootstrapRequest = { method: string; header: (name: string) => string | null };
export type BootstrapDependencies = {
  read: EnvReader;
  /** Calls public.bootstrap_admin(p_email) with a service-role client. */
  callBootstrap: (email: string) => Promise<{ data: unknown; error: unknown }>;
  /** Receives only fixed, non-sensitive event names. */
  log?: (event: string) => void;
};

export async function handleAdminBootstrap(request: BootstrapRequest, deps: BootstrapDependencies): Promise<BootstrapResponse> {
  const log = deps.log ?? (() => undefined);
  if (request.method !== 'POST') return { status: 405, body: { error: 'POST is required.' } };

  const loaded = loadAdminBootstrapConfig(deps.read);
  if (!loaded.ok && loaded.reason === 'disabled') return { status: 404, body: { error: 'Not found.' } };
  if (!loaded.ok && (loaded.reason === 'missing_secret' || loaded.reason === 'weak_secret')) {
    log(`admin-bootstrap config error: ${loaded.reason}`);
    return { status: 503, body: { error: 'Admin bootstrap is not configured.' } };
  }

  // Authenticate before revealing anything else about configuration.
  const configuredSecret = deps.read(ADMIN_BOOTSTRAP_ENV.secret)?.trim() ?? '';
  const presented = request.header(ADMIN_BOOTSTRAP_SECRET_HEADER) ?? '';
  if (!presented || !constantTimeEquals(presented, configuredSecret)) {
    log('admin-bootstrap unauthorized');
    return { status: 401, body: { error: 'Unauthorized.' } };
  }

  if (!loaded.ok) {
    log(`admin-bootstrap config error: ${loaded.reason}`);
    return { status: 500, body: { error: loaded.reason === 'missing_email' ? 'The admin email is not configured.' : 'The configured admin email is invalid.' } };
  }

  let result: { data: unknown; error: unknown };
  try {
    result = await deps.callBootstrap(loaded.config.adminEmail);
  } catch {
    log('admin-bootstrap database call failed');
    return { status: 500, body: { error: 'Admin bootstrap failed. No changes were confirmed.' } };
  }
  if (result.error) {
    log('admin-bootstrap database error');
    return { status: 500, body: { error: 'Admin bootstrap failed. No changes were confirmed.' } };
  }
  const outcome = interpretBootstrapResult(result.data);
  if (!outcome) {
    log('admin-bootstrap unexpected result');
    return { status: 500, body: { error: 'Admin bootstrap returned an unexpected result.' } };
  }
  log(`admin-bootstrap outcome: ${outcome}`);
  return outcomeResponse(outcome);
}
