import { describe, expect, it } from '@jest/globals';
import { buildReminderCandidates, canDeliverReminder, daysUntilExpiry, isDuplicateReminder, isValidTimeZone, localClock, normalizeChannels, nextRetryAt, reminderWindowOpen, type ReminderPreference } from '../scheduler';
import { getPermissionState } from '../permission';

const preference: ReminderPreference = { enabled: true, warranty_reminders_enabled: true, reminder_days: [30, 15, 7, 1, 0], expired_follow_up_days: 30, notification_channels: ['in_app'] };

describe('warranty notification scheduling', () => {
  it('uses the saved user time zone calendar and opens the reminder window at 09:00 local time', () => {
    const now = new Date('2026-01-01T03:45:00.000Z');
    const clock = localClock(now, 'Asia/Kolkata');
    expect(clock).toEqual({ date: '2026-01-01', hour: 9, timeZone: 'Asia/Kolkata' });
    expect(reminderWindowOpen({ ...clock, hour: 8 })).toBe(false);
    expect(reminderWindowOpen(clock)).toBe(true);
    expect(localClock(new Date('2026-01-01T23:30:00.000Z'), 'Pacific/Kiritimati').date).toBe('2026-01-02');
    expect(localClock(now, 'not/a-real-zone').timeZone).toBe('UTC');
    expect(isValidTimeZone('America/Los_Angeles')).toBe(true);
    expect(isValidTimeZone('not/a-real-zone')).toBe(false);
  });

  it('keeps in-app history enabled while normalizing delivery channels', () => {
    expect(normalizeChannels(['web_push', 'unsupported', 'native_push'])).toEqual(['in_app', 'native_push', 'web_push']);
    expect(normalizeChannels([])).toEqual(['in_app']);
  });

  it('uses UTC calendar dates and generates configured milestones', () => {
    expect(daysUntilExpiry('2026-01-01T23:00:00-08:00', '2026-01-31')).toBe(30);
    expect(buildReminderCandidates('w1', '2026-01-31', '2026-01-16', preference)).toEqual([{ warrantyId: 'w1', expiryDate: '2026-01-31', daysBefore: 15, key: 'expiry:15' }]);
    expect(buildReminderCandidates('w1', '2026-01-31', '2026-01-31', preference)[0]?.key).toBe('expiry:0');
  });

  it('respects disabled preferences and can schedule optional post-expiry follow-up', () => {
    expect(buildReminderCandidates('w1', '2026-01-31', '2026-01-01', { ...preference, enabled: false })).toEqual([]);
    expect(buildReminderCandidates('w1', '2026-01-31', '2026-03-02', preference)[0]?.key).toBe('expired:30');
    expect(buildReminderCandidates('w1', '2026-01-31', '2026-03-02', { ...preference, expired_follow_up_days: null })).toEqual([]);
  });

  it('deduplicates by reminder key and expiry revision', () => {
    const candidate = buildReminderCandidates('w1', '2026-01-31', '2026-01-01', preference)[0]!;
    expect(isDuplicateReminder([{ key: 'expiry:30', expiryDate: '2026-01-31' }], candidate)).toBe(true);
    expect(isDuplicateReminder([{ key: 'expiry:30', expiryDate: '2026-02-01' }], candidate)).toBe(false);
  });

  it('cancels deleted warranties, changed expiry dates and disabled owner preferences', () => {
    const base = { warrantyExists: true, currentExpiry: '2026-01-31', scheduledExpiry: '2026-01-31', reminderKey: 'expiry:30', status: 'active', preferences: preference };
    expect(canDeliverReminder(base)).toBe(true);
    expect(canDeliverReminder({ ...base, warrantyExists: false })).toBe(false);
    expect(canDeliverReminder({ ...base, currentExpiry: '2026-02-01' })).toBe(false);
    expect(canDeliverReminder({ ...base, preferences: { ...preference, warranty_reminders_enabled: false } })).toBe(false);
    expect(canDeliverReminder({ ...base, preferences: { ...preference, reminder_days: [7, 1, 0] } })).toBe(false);
    expect(canDeliverReminder({ ...base, reminderKey: 'expired:30', currentExpiry: '2026-01-31' })).toBe(true);
  });

  it('backs off retries and stops after five attempts', () => {
    expect(nextRetryAt(1, 0)).toBe(new Date(5 * 60_000).toISOString());
    expect(nextRetryAt(4, 0)).toBe(new Date(40 * 60_000).toISOString());
    expect(nextRetryAt(5, 0)).toBeNull();
  });
});

describe('notification permission fallback states', () => {
  it('reports unsupported, insecure, denied, and granted cases', () => {
    expect(getPermissionState({ supported: false, secure: true, permission: 'default', configured: true })).toBe('unsupported');
    expect(getPermissionState({ supported: true, secure: false, permission: 'granted', configured: true })).toBe('insecure');
    expect(getPermissionState({ supported: true, secure: true, permission: 'denied', configured: true })).toBe('denied');
    expect(getPermissionState({ supported: true, secure: true, permission: 'granted', configured: true })).toBe('granted');
    expect(getPermissionState({ supported: true, secure: true, permission: 'default', configured: true })).toBe('prompt');
  });
});
