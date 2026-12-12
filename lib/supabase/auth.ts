import * as WebBrowser from 'expo-web-browser';
import type { AuthError } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import { completeAuthFromUrl, getAuthCallbackUrl } from './auth-callback';
import { supabase, supabaseConfigError } from './client';
import { unregisterCurrentDevice } from '@/lib/notifications/registration';

WebBrowser.maybeCompleteAuthSession();

export type AuthResult = { error: string | null; cancelled?: boolean; warning?: string };

function authResult(error: AuthError | null): AuthResult {
  return { error: error?.message ?? null };
}

function notConfigured(): AuthResult | null {
  return supabaseConfigError ? { error: supabaseConfigError } : null;
}

export async function signUp(email: string, password: string, fullName?: string): Promise<AuthResult> {
  const blocked = notConfigured();
  if (blocked) return blocked;
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: fullName ? { full_name: fullName } : undefined,
      emailRedirectTo: getAuthCallbackUrl(),
    },
  });
  return authResult(error);
}

export async function signInWithPassword(email: string, password: string): Promise<AuthResult> {
  const blocked = notConfigured();
  if (blocked) return blocked;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return authResult(error);
}

export async function signOut(): Promise<AuthResult> {
  let cleanupError: string | null = null;
  try { cleanupError = (await unregisterCurrentDevice()).error; }
  catch { cleanupError = 'The device subscription could not be removed.'; }
  const { error } = await supabase.auth.signOut();
  return { error: error?.message ?? null, warning: !error && cleanupError ? `Signed out, but ${cleanupError}` : undefined };
}

/** Sends a reset email. The platform-specific callback completes the PKCE recovery flow. */
export async function requestPasswordReset(email: string): Promise<AuthResult> {
  const blocked = notConfigured();
  if (blocked) return blocked;
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: getAuthCallbackUrl() });
  return authResult(error);
}

export async function updatePassword(password: string): Promise<AuthResult> {
  const { error } = await supabase.auth.updateUser({ password });
  return authResult(error);
}

/**
 * Google sign-in uses the browser's top-level redirect on Web and an auth session on native.
 * Google credentials remain in the Supabase dashboard; no provider secret is bundled.
 */
export async function signInWithGoogle(): Promise<AuthResult> {
  const blocked = notConfigured();
  if (blocked) return blocked;

  const callbackUrl = getAuthCallbackUrl();
  if (Platform.OS === 'web') {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callbackUrl } });
    return authResult(error);
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: callbackUrl, skipBrowserRedirect: true },
  });
  if (error) return authResult(error);
  if (!data?.url) return { error: 'Supabase did not return a Google sign-in URL.' };

  const result = await WebBrowser.openAuthSessionAsync(data.url, callbackUrl);
  if (result.type === 'cancel' || result.type === 'dismiss') {
    return { error: null, cancelled: true };
  }
  if (result.type !== 'success') return { error: 'Google sign-in did not complete. Please try again.' };

  const completed = await completeAuthFromUrl(result.url);
  return { error: completed.error };
}
