import type { User } from '@supabase/supabase-js';

import { supabase, supabaseConfigError } from '../client';
import type { DateFormatPreference, Tables } from '../database.types';
import type { ServiceResult } from '../errors';
import { getAuthCallbackUrl } from '../auth-callback';
import { matchesDocumentSignature } from './documents';
import {
  AVATAR_MIME_TYPES, DELETE_CONFIRMATION_PHRASE, MAX_AVATAR_BYTES, avatarStoragePath, isCurrencyCode, isDateFormatPreference,
  isExternalAvatarUrl, isOwnAvatarPath, validateEmail, validateFullName, validateNewPassword,
} from '@/lib/settings/model';

const BUCKET = 'lifeledger-documents';
export type ProfileRecord = Tables<'profiles'>;
export type AccountProfile = {
  profile: ProfileRecord;
  userId: string;
  email: string | null;
  /** Address awaiting confirmation after an email change request, if any. */
  pendingEmail: string | null;
  createdAt: string | null;
  /** True when the account can sign in with a password (not only Google). */
  hasPassword: boolean;
};
export type AccountStats = {
  documents: number; products: number; warranties: number;
  /** Null when the storage usage function is not installed yet; never an estimate. */
  storage: { objectCount: number; totalBytes: number } | null;
  storageUnavailableReason: string | null;
};
export type ProfileUpdate = { full_name?: string | null; preferred_currency?: string | null; date_format?: DateFormatPreference };

const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });
const MIGRATION_HINT = 'Regional settings need database migration 20261212000900 to be applied first.';

async function currentUser(): Promise<{ user: User | null; error: string | null }> {
  if (supabaseConfigError) return { user: null, error: supabaseConfigError };
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? { user: null, error: error?.message ?? 'Sign in to manage your account.' } : { user: data.user, error: null };
}

function friendlyColumnError(message: string): string {
  return /date_format|preferred_currency|column .* does not exist|schema cache/i.test(message) ? MIGRATION_HINT : message;
}

function normalizeProfile(row: ProfileRecord): ProfileRecord {
  // Before migration 000900 these columns are absent; fall back to the documented defaults.
  return { ...row, preferred_currency: row.preferred_currency ?? null, date_format: isDateFormatPreference(row.date_format) ? row.date_format : 'system' };
}

export async function getAccountProfile(): Promise<ServiceResult<AccountProfile>> {
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.from('profiles').select('*').eq('id', auth.user.id).maybeSingle();
  if (error) return fail(error.message);
  if (!data) return fail('Your profile could not be found. Sign out and sign in again.');
  const providers = Array.isArray(auth.user.app_metadata?.providers) ? auth.user.app_metadata.providers as string[] : [auth.user.app_metadata?.provider].filter(Boolean) as string[];
  return {
    data: {
      profile: normalizeProfile(data), userId: auth.user.id, email: auth.user.email ?? data.email ?? null,
      pendingEmail: auth.user.new_email ?? null, createdAt: auth.user.created_at ?? data.created_at ?? null,
      hasPassword: providers.includes('email'),
    },
    error: null,
  };
}

export function buildProfileUpdate(input: ProfileUpdate): { update: ProfileUpdate; error: string | null } {
  const update: ProfileUpdate = {};
  if (input.full_name !== undefined) {
    const name = validateFullName(input.full_name ?? '');
    if (name.error) return { update: {}, error: name.error };
    update.full_name = name.value;
  }
  if (input.preferred_currency !== undefined) {
    if (input.preferred_currency !== null && !isCurrencyCode(input.preferred_currency)) return { update: {}, error: 'Choose a supported currency.' };
    update.preferred_currency = input.preferred_currency;
  }
  if (input.date_format !== undefined) {
    if (!isDateFormatPreference(input.date_format)) return { update: {}, error: 'Choose a supported date format.' };
    update.date_format = input.date_format;
  }
  return { update, error: Object.keys(update).length ? null : 'There are no changes to save.' };
}

export async function updateProfile(input: ProfileUpdate): Promise<ServiceResult<ProfileRecord>> {
  const built = buildProfileUpdate(input);
  if (built.error) return fail(built.error);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.from('profiles').update(built.update).eq('id', auth.user.id).select('*').single();
  return error ? fail(friendlyColumnError(error.message)) : { data: normalizeProfile(data), error: null };
}

export function validateAvatarFile(content: ArrayBuffer, mimeType: string): string | null {
  if (!(AVATAR_MIME_TYPES as readonly string[]).includes(mimeType)) return 'Choose a JPEG, PNG or WebP image.';
  if (content.byteLength === 0) return 'The selected image is empty.';
  if (content.byteLength > MAX_AVATAR_BYTES) return 'Choose an image of 5 MB or less.';
  if (!matchesDocumentSignature(content, mimeType)) return 'The image contents do not match its file type.';
  return null;
}

/** Uploads a new avatar into the caller's private profile folder, then removes the previous one. */
export async function uploadAvatar(content: ArrayBuffer, mimeType: string): Promise<ServiceResult<ProfileRecord>> {
  const invalid = validateAvatarFile(content, mimeType);
  if (invalid) return fail(invalid);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const path = avatarStoragePath(auth.user.id, mimeType);
  if (!path) return fail('The avatar could not be stored for this account.');
  const previous = await supabase.from('profiles').select('avatar_url').eq('id', auth.user.id).maybeSingle();
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, content, { contentType: mimeType, upsert: false });
  if (uploadError) return fail(uploadError.message);
  const { data, error } = await supabase.from('profiles').update({ avatar_url: path }).eq('id', auth.user.id).select('*').single();
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return fail(error.message);
  }
  const old = previous.data?.avatar_url;
  if (isOwnAvatarPath(auth.user.id, old) && old !== path) await supabase.storage.from(BUCKET).remove([old]);
  return { data: normalizeProfile(data), error: null };
}

export async function removeAvatar(): Promise<ServiceResult<ProfileRecord>> {
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const previous = await supabase.from('profiles').select('avatar_url').eq('id', auth.user.id).maybeSingle();
  const { data, error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', auth.user.id).select('*').single();
  if (error) return fail(error.message);
  const old = previous.data?.avatar_url;
  if (isOwnAvatarPath(auth.user.id, old)) await supabase.storage.from(BUCKET).remove([old]);
  return { data: normalizeProfile(data), error: null };
}

/** External (e.g. Google) avatars are shown as-is; private avatars get a short-lived signed URL. */
export async function getAvatarDisplayUrl(avatarUrl: string | null): Promise<ServiceResult<string | null>> {
  if (!avatarUrl) return { data: null, error: null };
  if (isExternalAvatarUrl(avatarUrl)) return { data: avatarUrl, error: null };
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  if (!isOwnAvatarPath(auth.user.id, avatarUrl)) return { data: null, error: null };
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(avatarUrl, 3600);
  return error ? fail(error.message) : { data: data.signedUrl, error: null };
}

/** Supabase sends confirmation links; the address changes only after they are confirmed. */
export async function requestEmailChange(newEmail: string, currentEmail: string | null): Promise<ServiceResult<string>> {
  const checked = validateEmail(newEmail, currentEmail);
  if (checked.error || !checked.value) return fail(checked.error ?? 'Enter a valid email address.');
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { error } = await supabase.auth.updateUser({ email: checked.value }, { emailRedirectTo: getAuthCallbackUrl() });
  return error ? fail(error.message) : { data: checked.value, error: null };
}

/** Re-verifies the current password before setting a new one. */
export async function changePassword(current: string, next: string, confirm: string): Promise<ServiceResult<true>> {
  const invalid = validateNewPassword(current, next, confirm);
  if (invalid) return fail(invalid);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  if (!auth.user.email) return fail('This account has no email address for password sign-in.');
  const { error: verifyError } = await supabase.auth.signInWithPassword({ email: auth.user.email, password: current });
  if (verifyError) return fail('Your current password is incorrect.');
  const { error } = await supabase.auth.updateUser({ password: next });
  return error ? fail(error.message) : { data: true, error: null };
}

/**
 * Revokes this account's other refresh tokens. Other devices are signed out when their current
 * access token expires (up to the project's JWT lifetime), not instantly.
 */
export async function signOutOtherSessions(): Promise<ServiceResult<true>> {
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { error } = await supabase.auth.signOut({ scope: 'others' });
  return error ? fail(error.message) : { data: true, error: null };
}

export async function getAccountStats(): Promise<ServiceResult<AccountStats>> {
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const userId = auth.user.id;
  const count = (table: 'documents' | 'products' | 'warranties') => supabase.from(table).select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const [documents, products, warranties, storage] = await Promise.all([count('documents'), count('products'), count('warranties'), supabase.rpc('get_my_storage_usage')]);
  const error = documents.error ?? products.error ?? warranties.error;
  if (error) return fail(error.message);
  const row = Array.isArray(storage.data) ? storage.data[0] : null;
  return {
    data: {
      documents: documents.count ?? 0, products: products.count ?? 0, warranties: warranties.count ?? 0,
      storage: !storage.error && row ? { objectCount: Number(row.object_count), totalBytes: Number(row.total_bytes) } : null,
      storageUnavailableReason: storage.error ? 'Storage usage needs database migration 20261212000900.' : null,
    },
    error: null,
  };
}

/**
 * Asks the server-side delete-account Edge Function to remove this account. The function verifies the
 * caller's session, deletes only that user's files, then deletes the auth user (database rows cascade).
 */
export async function requestAccountDeletion(confirmation: string): Promise<ServiceResult<true>> {
  if (confirmation.trim() !== DELETE_CONFIRMATION_PHRASE) return fail(`Type ${DELETE_CONFIRMATION_PHRASE} to confirm.`);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirmation: DELETE_CONFIRMATION_PHRASE } });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    if (status === 404 || /failed to send|not found|fetch/i.test(error.message)) return fail('Account deletion is not available yet: the delete-account service has not been deployed.');
    return fail('Your account could not be deleted. Nothing was removed; please try again later.');
  }
  if (!data || (data as { deleted?: unknown }).deleted !== true) return fail('Your account could not be deleted. Please try again later.');
  await supabase.auth.signOut({ scope: 'local' });
  return { data: true, error: null };
}
