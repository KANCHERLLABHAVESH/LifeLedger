import { supabase } from './client';
import { Platform } from 'react-native';
import { publicWebUrl } from '@/lib/config/public-environment';

/**
 * Native OAuth and email redirect target. Web uses the current site's /auth/callback route.
 * Both targets must be included in the Supabase Auth redirect allowlist. Expo Go cannot
 * receive the native `lifeledger://` link.
 */
export const AUTH_CALLBACK_URL = 'lifeledger://auth/callback';

/** Native builds use the app scheme; browser builds return to the current site's Expo Router route. */
export function getAuthCallbackUrl(platform: string = Platform.OS, webOrigin?: string): string {
  if (platform !== 'web') return AUTH_CALLBACK_URL;
  const origin = webOrigin
    ?? (typeof window !== 'undefined' ? window.location.origin : publicWebUrl)
    ?? 'http://localhost:8081';
  return `${origin.replace(/\/$/, '')}/auth/callback`;
}

/**
 * Email link types that Supabase verifies with verifyOtp({ token_hash, type }). Unlike a PKCE `code`,
 * a token_hash link needs no code verifier, so it also works when the email is opened in a different
 * browser or on another device than the one that requested it.
 */
export const EMAIL_OTP_TYPES = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'] as const;
export type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

export type CallbackParams =
  | { kind: 'code'; code: string }
  | { kind: 'token_hash'; tokenHash: string; type: EmailOtpType }
  | { kind: 'error'; message: string }
  | { kind: 'empty' };

export type CallbackResult = { error: string | null; isPasswordRecovery: boolean };

function readParams(url: string): URLSearchParams {
  const params = new URLSearchParams();
  const hashIndex = url.indexOf('#');
  const beforeHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  if (queryIndex !== -1) new URLSearchParams(beforeHash.slice(queryIndex + 1)).forEach((v, k) => params.set(k, v));
  // Providers report some errors in the fragment instead of the query.
  if (hashIndex !== -1) new URLSearchParams(url.slice(hashIndex + 1)).forEach((v, k) => params.set(k, v));
  return params;
}

/** Extracts the PKCE authorization code or the provider error from a callback URL. */
export function parseCallbackUrl(url: string): CallbackParams {
  const params = readParams(url);
  const error = params.get('error_description') ?? params.get('error');
  if (error) return { kind: 'error', message: error.replace(/\+/g, ' ') };
  const tokenHash = params.get('token_hash');
  if (tokenHash) {
    const type = params.get('type');
    if (!type || !(EMAIL_OTP_TYPES as readonly string[]).includes(type)) {
      return { kind: 'error', message: 'This email link is missing a valid type. Request a new link.' };
    }
    return { kind: 'token_hash', tokenHash, type: type as EmailOtpType };
  }
  const code = params.get('code');
  if (code) return { kind: 'code', code };
  return { kind: 'empty' };
}

// The same callback can arrive twice on Android: once as the result of
// openAuthSessionAsync and once as a deep link routed to /auth/callback.
// A PKCE code is single-use, so share one exchange per code.
const exchanges = new Map<string, Promise<CallbackResult>>();

export function exchangeCallbackCode(code: string): Promise<CallbackResult> {
  const existing = exchanges.get(code);
  if (existing) return existing;
  const pending = supabase.auth
    .exchangeCodeForSession(code)
    .then(({ data, error }): CallbackResult => ({
      error: error ? error.message : null,
      // auth-js returns redirectType at runtime ('recovery' for reset links) but omits it from the success type.
      isPasswordRecovery: !error && (data as { redirectType?: string | null }).redirectType === 'recovery',
    }))
    .catch((cause: unknown): CallbackResult => ({
      error: cause instanceof Error ? cause.message : 'Could not complete sign-in.',
      isPasswordRecovery: false,
    }));
  exchanges.set(code, pending);
  return pending;
}

const verifications = new Map<string, Promise<CallbackResult>>();

/** Verifies a token_hash email link. Shared per token (single-use), like exchangeCallbackCode. */
export function verifyEmailTokenHash(tokenHash: string, type: EmailOtpType): Promise<CallbackResult> {
  const existing = verifications.get(tokenHash);
  if (existing) return existing;
  const pending = supabase.auth
    .verifyOtp({ token_hash: tokenHash, type })
    .then(({ error }): CallbackResult => ({
      error: error ? error.message : null,
      isPasswordRecovery: !error && type === 'recovery',
    }))
    .catch((cause: unknown): CallbackResult => ({
      error: cause instanceof Error ? cause.message : 'Could not verify this email link.',
      isPasswordRecovery: false,
    }));
  verifications.set(tokenHash, pending);
  return pending;
}

/** Plain-language replacement for the SDK's PKCE verifier error, which mentions SSR frameworks. */
export function friendlyCallbackError(message: string): string {
  return /code verifier/i.test(message)
    ? 'This link was opened in a different browser or device from the one where it was requested. Open it in the same browser, or request a new link here.'
    : message;
}

/** Completes sign-in from a full callback URL. */
export async function completeAuthFromUrl(url: string): Promise<CallbackResult> {
  const parsed = parseCallbackUrl(url);
  if (parsed.kind === 'error') return { error: parsed.message, isPasswordRecovery: false };
  if (parsed.kind === 'token_hash') return verifyEmailTokenHash(parsed.tokenHash, parsed.type);
  if (parsed.kind === 'empty') {
    return { error: 'The sign-in callback did not include an authorization code.', isPasswordRecovery: false };
  }
  return exchangeCallbackCode(parsed.code);
}
