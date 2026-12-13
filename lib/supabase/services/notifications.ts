import { supabase, supabaseConfigError } from '../client';
import type { Tables } from '../database.types';
import type { ServiceResult } from '../errors';
import { isValidTimeZone, normalizeChannels } from '@/lib/notifications/scheduler';

export type NotificationPreference = Tables<'notification_preferences'>;
export type NotificationLog = Tables<'notification_logs'>;
export type NotificationChannel = NotificationPreference['notification_channels'][number];
export type DevicePlatform = 'ios' | 'android' | 'web';
const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });

async function currentUser(): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? { id: null, error: error?.message ?? 'Sign in to manage notifications.' } : { id: data.user.id, error: null };
}

export async function getNotificationPreferences(): Promise<ServiceResult<NotificationPreference>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { data, error } = await supabase.from('notification_preferences').select('*').eq('user_id', user.id).maybeSingle();
  return error ? fail(error.message) : data ? { data, error: null } : fail('Notification preferences are not available.');
}

export type NotificationPreferenceUpdate = Partial<Pick<NotificationPreference, 'enabled' | 'warranty_reminders_enabled' | 'reminder_days' | 'expired_follow_up_days' | 'notification_channels' | 'timezone'>>;

/**
 * Sends only user-editable fields and always keeps in-app history. A time zone chosen explicitly
 * (for example in Settings) is sent as-is and is never replaced by the device zone.
 */
export function buildPreferenceUpdate(input: NotificationPreferenceUpdate): NotificationPreferenceUpdate {
  const update: NotificationPreferenceUpdate = { ...input };
  if (input.notification_channels) update.notification_channels = normalizeChannels(input.notification_channels);
  if (update.timezone !== undefined && update.timezone !== null && !isValidTimeZone(update.timezone)) delete update.timezone;
  return update;
}

/** The device zone is recorded only while no zone is saved, so a manual choice is never overwritten. */
export function shouldRecordDeviceTimeZone(input: NotificationPreferenceUpdate, savedTimeZone: string | null, deviceTimeZone: string | null): deviceTimeZone is string {
  return input.timezone === undefined && savedTimeZone === null && isValidTimeZone(deviceTimeZone);
}

export function currentDeviceTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null; } catch { return null; }
}

export async function updateNotificationPreferences(input: NotificationPreferenceUpdate): Promise<ServiceResult<NotificationPreference>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { data, error } = await supabase.from('notification_preferences').update(buildPreferenceUpdate(input)).eq('user_id', user.id).select('*').single();
  if (error) return fail(error.message);
  const deviceZone = currentDeviceTimeZone();
  if (shouldRecordDeviceTimeZone(input, data.timezone ?? null, deviceZone)) {
    // Conditional on "still null" so a zone saved meanwhile (another device, Settings) is kept.
    const filled = await supabase.from('notification_preferences').update({ timezone: deviceZone }).eq('user_id', user.id).is('timezone', null).select('*').maybeSingle();
    if (!filled.error && filled.data) return { data: filled.data, error: null };
  }
  return { data, error: null };
}

export async function listNotifications(limit = 50): Promise<ServiceResult<NotificationLog[]>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  // Only delivered reminders belong in the user's history; scheduled, processing, failed and cancelled rows are server state.
  const { data, error } = await supabase.from('notification_logs').select('*').eq('user_id', user.id).eq('status', 'sent').order('sent_at', { ascending: false }).limit(limit);
  return error ? fail(error.message) : { data: data ?? [], error: null };
}

export async function getUnreadNotificationCount(): Promise<ServiceResult<number>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { count, error } = await supabase.from('notification_logs').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'sent').is('read_at', null);
  return error ? fail(error.message) : { data: count ?? 0, error: null };
}

export async function markNotificationRead(id: string): Promise<ServiceResult<true>> {
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { error } = await supabase.from('notification_logs').update({ read_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id);
  return error ? fail(error.message) : { data: true, error: null };
}

export async function markAllNotificationsRead(): Promise<ServiceResult<true>> {
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { error } = await supabase.from('notification_logs').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).eq('status', 'sent').is('read_at', null);
  return error ? fail(error.message) : { data: true, error: null };
}

export async function registerDeviceToken(platform: DevicePlatform, token: string): Promise<ServiceResult<true>> {
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  // Server-side takeover: removes this token from any other account (shared phone/browser) and binds it to the caller.
  const { error } = await supabase.rpc('register_device_token', { p_token: token, p_platform: platform });
  return error ? fail(error.message) : { data: true, error: null };
}

export async function removeDeviceToken(token: string): Promise<ServiceResult<true>> {
  const user = await currentUser(); if (!user.id) return fail(user.error!);
  const { error } = await supabase.rpc('remove_device_token', { p_token: token });
  return error ? fail(error.message) : { data: true, error: null };
}
