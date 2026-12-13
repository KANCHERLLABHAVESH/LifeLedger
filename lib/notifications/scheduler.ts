export const DEFAULT_REMINDER_DAYS = [30, 15, 7, 1, 0] as const;
export const DEFAULT_EXPIRED_FOLLOW_UP_DAYS = 30;
/** Reminders for a day are created from this local hour, so nobody is woken at midnight. */
export const REMINDER_LOCAL_HOUR = 9;

export type ReminderPreference = {
  enabled: boolean;
  warranty_reminders_enabled: boolean;
  reminder_days: number[];
  expired_follow_up_days: number | null;
  notification_channels: string[];
  timezone?: string | null;
};

export type LocalClock = { date: string; hour: number; timeZone: string };

/** True when the runtime recognises the IANA time zone name. */
export function isValidTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone }); return true; } catch { return false; }
}

/**
 * The user's calendar date and hour at `now`. Unknown or missing zones fall back to UTC,
 * matching the behaviour before time zones were stored.
 */
export function localClock(now: Date, timeZone: string | null | undefined): LocalClock {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) % 24, timeZone: zone };
}

/** Whether reminders for the user's current local day may be created yet. */
export function reminderWindowOpen(clock: LocalClock, startHour = REMINDER_LOCAL_HOUR): boolean {
  return clock.hour >= startHour;
}

export type ReminderCandidate = { warrantyId: string; expiryDate: string; daysBefore: number; key: string };

export function dateOnlyUtc(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value.slice(0, 10);
}

export function daysUntilExpiry(today: string, expiry: string): number {
  const start = Date.parse(`${dateOnlyUtc(today)}T00:00:00Z`);
  const end = Date.parse(`${dateOnlyUtc(expiry)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('Invalid date-only value.');
  return Math.round((end - start) / 86_400_000);
}

export function buildReminderCandidates(
  warrantyId: string,
  expiryDate: string,
  today: string,
  preferences: ReminderPreference,
): ReminderCandidate[] {
  if (!preferences.enabled || !preferences.warranty_reminders_enabled) return [];
  const until = daysUntilExpiry(today, expiryDate);
  const candidates = preferences.reminder_days
    .filter((day) => day >= 0 && day === until)
    .map((day) => ({ warrantyId, expiryDate: dateOnlyUtc(expiryDate), daysBefore: day, key: `expiry:${day}` }));
  if (preferences.expired_follow_up_days !== null && until === -preferences.expired_follow_up_days) {
    candidates.push({ warrantyId, expiryDate: dateOnlyUtc(expiryDate), daysBefore: until, key: `expired:${Math.abs(until)}` });
  }
  return candidates;
}

export function canDeliverReminder(input: {
  warrantyExists: boolean;
  currentExpiry: string | null;
  scheduledExpiry: string | null;
  reminderKey: string | null;
  status: string;
  preferences: ReminderPreference | null;
}): boolean {
  const preference = input.preferences;
  const scheduleStillEnabled = preference !== null && (
    input.reminderKey?.startsWith('expiry:') === true
      ? preference.reminder_days.includes(Number(input.reminderKey.slice('expiry:'.length)))
      : input.reminderKey?.startsWith('expired:') === true
        ? preference.expired_follow_up_days === Number(input.reminderKey.slice('expired:'.length))
        : false
  );
  return input.warrantyExists && input.currentExpiry !== null &&
    input.currentExpiry === input.scheduledExpiry && input.status !== 'cancelled' && scheduleStillEnabled &&
    Boolean(preference?.enabled && preference.warranty_reminders_enabled);
}

export function nextRetryAt(attempt: number, now = Date.now()): string | null {
  if (attempt >= 5) return null;
  const delayMinutes = Math.min(60, 2 ** Math.max(0, attempt - 1) * 5);
  return new Date(now + delayMinutes * 60_000).toISOString();
}

export type NotificationChannelName = 'in_app' | 'native_push' | 'web_push';

/** In-app history is always kept; push channels are added or removed by the user. */
export function normalizeChannels(channels: readonly string[]): NotificationChannelName[] {
  const allowed: NotificationChannelName[] = ['in_app', 'native_push', 'web_push'];
  const selected = new Set(channels.filter((item): item is NotificationChannelName => (allowed as string[]).includes(item)));
  selected.add('in_app');
  return allowed.filter((item) => selected.has(item));
}

export function isDuplicateReminder(existing: Array<{ key: string; expiryDate: string }>, candidate: ReminderCandidate): boolean {
  return existing.some((item) => item.key === candidate.key && item.expiryDate === candidate.expiryDate);
}
