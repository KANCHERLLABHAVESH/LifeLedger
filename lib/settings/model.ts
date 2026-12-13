import type { DateFormatPreference } from '@/lib/supabase/database.types';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System default' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export const DATE_FORMAT_OPTIONS: { value: DateFormatPreference; label: string }[] = [
  { value: 'system', label: 'Device default' },
  { value: 'dd/mm/yyyy', label: 'DD/MM/YYYY' },
  { value: 'mm/dd/yyyy', label: 'MM/DD/YYYY' },
  { value: 'yyyy-mm-dd', label: 'YYYY-MM-DD' },
];

/** Common ISO 4217 codes offered in settings. Amounts are never converted between currencies. */
export const CURRENCY_OPTIONS = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'AED', 'JPY', 'CNY'] as const;

export const COMMON_TIME_ZONES = ['UTC', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles'] as const;

export const DELETE_CONFIRMATION_PHRASE = 'DELETE';
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export function resolveTheme(preference: ThemePreference, system: 'light' | 'dark' | null | undefined): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function isDateFormatPreference(value: unknown): value is DateFormatPreference {
  return DATE_FORMAT_OPTIONS.some((option) => option.value === value);
}

export function isCurrencyCode(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) return false;
  try { new Intl.NumberFormat('en', { style: 'currency', currency: value }); return true; } catch { return false; }
}

export function validateFullName(value: string): { value: string | null; error: string | null } {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return { value: null, error: null };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return { value: null, error: 'Your name contains unsupported characters.' };
  if (trimmed.length > 100) return { value: null, error: 'Use 100 characters or fewer for your name.' };
  return { value: trimmed, error: null };
}

export function validateEmail(value: string, currentEmail: string | null | undefined): { value: string | null; error: string | null } {
  const email = value.trim().toLowerCase();
  if (!email) return { value: null, error: 'Enter your new email address.' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { value: null, error: 'Enter a valid email address.' };
  if (currentEmail && email === currentEmail.trim().toLowerCase()) return { value: null, error: 'This is already your email address.' };
  return { value: email, error: null };
}

export function validateNewPassword(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password.';
  if (next.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for the new password.`;
  if (next.length > 72) return 'Use 72 characters or fewer for the new password.';
  if (next === current) return 'Choose a password that is different from your current one.';
  if (next !== confirm) return 'The new passwords do not match.';
  return null;
}

export function isDeletionConfirmed(typed: string, acknowledged: boolean): boolean {
  return acknowledged && typed.trim() === DELETE_CONFIRMATION_PHRASE;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Format a date-only value (YYYY-MM-DD) or timestamp using the user's preference. Date-only values
 * are calendar dates and are never shifted by time zone; timestamps are shown in `timeZone`.
 */
export function formatDateForDisplay(value: string | null | undefined, format: DateFormatPreference, timeZone?: string | null, locale?: string): string {
  if (!value) return '—';
  let year: number; let month: number; let day: number;
  const dateOnly = DATE_ONLY.exec(value);
  if (dateOnly) {
    [year, month, day] = [Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])];
  } else {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    const zone = timeZone && isIanaZone(timeZone) ? timeZone : undefined;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(parsed);
    const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
    [year, month, day] = [part('year'), part('month'), part('day')];
  }
  const dd = String(day).padStart(2, '0'); const mm = String(month).padStart(2, '0'); const yyyy = String(year).padStart(4, '0');
  if (format === 'dd/mm/yyyy') return `${dd}/${mm}/${yyyy}`;
  if (format === 'mm/dd/yyyy') return `${mm}/${dd}/${yyyy}`;
  if (format === 'yyyy-mm-dd') return `${yyyy}-${mm}-${dd}`;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(locale, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Format a saved amount. The record's own currency always wins; the preferred currency is used only
 * to label amounts whose currency was never recorded, and such amounts are marked as assumed.
 * The numeric value is never converted or changed.
 */
export function formatAmountForDisplay(amount: number, recordCurrency: string | null, preferredCurrency: string | null, locale?: string): { text: string; assumed: boolean } {
  const currency = isCurrencyCode(recordCurrency) ? recordCurrency : isCurrencyCode(preferredCurrency) ? preferredCurrency : null;
  // Rupee amounts always use Indian digit grouping (₹12,34,567.89), whatever the device locale.
  if (!locale && currency === 'INR') locale = 'en-IN';
  const plain = amount.toLocaleString(locale, { maximumFractionDigits: 2 });
  if (!currency) return { text: `${plain} · currency unspecified`, assumed: false };
  const assumed = !isCurrencyCode(recordCurrency);
  let text: string;
  try { text = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount); }
  catch { text = `${currency} ${plain}`; }
  return { text: assumed ? `${text} (assumed)` : text, assumed };
}

/**
 * Today's calendar date (YYYY-MM-DD) in the user's time zone, falling back to the device zone.
 * Warranty status and "days remaining" use this so expiry does not flip a day early or late when the
 * device clock is in a different zone from the user's chosen one.
 */
export function todayDateOnly(timeZone?: string | null, now = new Date()): string {
  if (timeZone && isIanaZone(timeZone)) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** The same calendar day as a device-local Date, for helpers that read getFullYear/getMonth/getDate. */
export function calendarToday(timeZone?: string | null, now = new Date()): Date {
  const [year, month, day] = todayDateOnly(timeZone, now).split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** A timestamp with its time of day, shown in the user's time zone and date format. */
export function formatDateTimeForDisplay(value: string | null | undefined, format: DateFormatPreference, timeZone?: string | null, locale?: string): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (DATE_ONLY.test(value) || Number.isNaN(parsed.getTime())) return formatDateForDisplay(value, format, timeZone, locale);
  const zone = timeZone && isIanaZone(timeZone) ? timeZone : undefined;
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(parsed);
  return `${formatDateForDisplay(value, format, timeZone, locale)}, ${time}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024; let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function isIanaZone(value: string | null | undefined): value is string {
  if (!value || value.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}

const AVATAR_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function avatarStoragePath(userId: string, mimeType: string, now = Date.now()): string | null {
  const extension = AVATAR_EXTENSIONS[mimeType];
  if (!extension || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  return `${userId}/profile/avatar-${now}.${extension}`;
}

/** True only for avatar objects inside this user's own private profile folder. */
export function isOwnAvatarPath(userId: string, path: string | null | undefined): path is string {
  return typeof path === 'string' && path.startsWith(`${userId}/profile/`) && !path.includes('..') && path.length <= 300;
}

export function isExternalAvatarUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https:\/\//.test(value) && value.length <= 2048;
}

export function initialsFor(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name ?? '').trim() || (email ?? '').trim();
  if (!source) return 'LL';
  const words = source.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : source.slice(0, 2)).toUpperCase();
}
