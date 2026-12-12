export const DEFAULT_REMINDER_DAYS = [30, 15, 7, 1, 0] as const;
export const DEFAULT_EXPIRED_FOLLOW_UP_DAYS = 30;

export type ReminderPreference = {
  enabled: boolean;
  warranty_reminders_enabled: boolean;
  reminder_days: number[];
  expired_follow_up_days: number | null;
  notification_channels: string[];
};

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

export function isDuplicateReminder(existing: Array<{ key: string; expiryDate: string }>, candidate: ReminderCandidate): boolean {
  return existing.some((item) => item.key === candidate.key && item.expiryDate === candidate.expiryDate);
}
