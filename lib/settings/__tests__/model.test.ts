import { describe, expect, it } from '@jest/globals';

import { getWarrantyStatus, remainingWarrantyDays } from '@/lib/warranties/logic';
import {
  avatarStoragePath, calendarToday, formatDateTimeForDisplay, todayDateOnly, formatAmountForDisplay, formatBytes, formatDateForDisplay, initialsFor, isCurrencyCode, isDateFormatPreference,
  isDeletionConfirmed, isExternalAvatarUrl, isIanaZone, isOwnAvatarPath, isThemePreference, resolveTheme, validateEmail,
  validateFullName, validateNewPassword,
} from '../model';

const USER = '11111111-2222-4333-8444-555555555555';

describe('theme resolution', () => {
  it('follows the device for "system" and honours explicit choices', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', null)).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
  });
  it('rejects unknown stored theme values', () => {
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('sepia')).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });
});

describe('profile and account validation', () => {
  it('normalises names and treats an empty name as "not set"', () => {
    expect(validateFullName('  Asha   Rao ')).toEqual({ value: 'Asha Rao', error: null });
    expect(validateFullName('   ')).toEqual({ value: null, error: null });
    expect(validateFullName('x'.repeat(101)).error).toMatch(/100 characters/);
    expect(validateFullName('bad\u0007name').error).toMatch(/unsupported/);
  });
  it('validates a new email and refuses the current one', () => {
    expect(validateEmail(' New@Example.com ', 'old@example.com')).toEqual({ value: 'new@example.com', error: null });
    expect(validateEmail('OLD@example.com', 'old@example.com').error).toMatch(/already/);
    expect(validateEmail('not-an-email', null).error).toMatch(/valid/);
    expect(validateEmail('', null).error).toMatch(/Enter/);
  });
  it('enforces password length, difference and confirmation', () => {
    expect(validateNewPassword('', 'newpassword', 'newpassword')).toMatch(/current/i);
    expect(validateNewPassword('oldpassword', 'short', 'short')).toMatch(/8/);
    expect(validateNewPassword('samepassword', 'samepassword', 'samepassword')).toMatch(/differ/i);
    expect(validateNewPassword('oldpassword', 'newpassword1', 'newpassword2')).toMatch(/match/i);
    expect(validateNewPassword('oldpassword', 'x'.repeat(73), 'x'.repeat(73))).toMatch(/72/);
    expect(validateNewPassword('oldpassword', 'newpassword1', 'newpassword1')).toBeNull();
  });
  it('requires both the typed phrase and the acknowledgement before deletion', () => {
    expect(isDeletionConfirmed('DELETE', true)).toBe(true);
    expect(isDeletionConfirmed(' DELETE ', true)).toBe(true);
    expect(isDeletionConfirmed('DELETE', false)).toBe(false);
    expect(isDeletionConfirmed('delete', true)).toBe(false);
    expect(isDeletionConfirmed('', true)).toBe(false);
  });
});

describe('regional formatting', () => {
  it('formats date-only values without shifting them across time zones', () => {
    expect(formatDateForDisplay('2026-03-01', 'dd/mm/yyyy', 'America/Los_Angeles')).toBe('01/03/2026');
    expect(formatDateForDisplay('2026-03-01', 'mm/dd/yyyy', 'Asia/Kolkata')).toBe('03/01/2026');
    expect(formatDateForDisplay('2026-03-01', 'yyyy-mm-dd')).toBe('2026-03-01');
  });
  it('shows timestamps on the calendar day of the chosen time zone', () => {
    expect(formatDateForDisplay('2026-03-01T20:00:00Z', 'yyyy-mm-dd', 'Asia/Kolkata')).toBe('2026-03-02');
    expect(formatDateForDisplay('2026-03-01T20:00:00Z', 'yyyy-mm-dd', 'UTC')).toBe('2026-03-01');
    expect(formatDateForDisplay('2026-03-01T20:00:00Z', 'yyyy-mm-dd', 'Not/AZone')).toMatch(/^2026-03-0[12]$/);
    expect(formatDateForDisplay(null, 'system')).toBe('—');
    expect(formatDateForDisplay('garbage', 'system')).toBe('garbage');
  });
  it('never converts a saved amount and keeps the record currency', () => {
    const inr = formatAmountForDisplay(1499.5, 'INR', 'USD', 'en-US');
    expect(inr.assumed).toBe(false);
    expect(inr.text).toContain('1,499.5');
    expect(inr.text).not.toContain('$');
  });
  it('labels unspecified currencies with the preference only as an assumption', () => {
    const assumed = formatAmountForDisplay(20, null, 'USD', 'en-US');
    expect(assumed).toEqual({ text: '$20.00 (assumed)', assumed: true });
    expect(formatAmountForDisplay(20, null, null, 'en-US')).toEqual({ text: '20 · currency unspecified', assumed: false });
  });
  it('validates currency codes, date formats and IANA zones', () => {
    expect(isCurrencyCode('INR')).toBe(true);
    expect(isCurrencyCode('inr')).toBe(false);
    expect(isCurrencyCode('RUPEES')).toBe(false);
    expect(isDateFormatPreference('dd/mm/yyyy')).toBe(true);
    expect(isDateFormatPreference('dd-mm-yy')).toBe(false);
    expect(isIanaZone('Asia/Kolkata')).toBe(true);
    expect(isIanaZone('Mars/Olympus')).toBe(false);
    expect(isIanaZone("UTC'; drop")).toBe(false);
  });
});

describe('storage info and avatars', () => {
  it('formats real byte counts and refuses invalid ones', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(-1)).toBe('Unavailable');
    expect(formatBytes(Number.NaN)).toBe('Unavailable');
  });
  it('stores avatars only inside the owner profile folder', () => {
    expect(avatarStoragePath(USER, 'image/png', 42)).toBe(`${USER}/profile/avatar-42.png`);
    expect(avatarStoragePath(USER, 'image/gif', 42)).toBeNull();
    expect(avatarStoragePath('../other', 'image/png', 42)).toBeNull();
    expect(isOwnAvatarPath(USER, `${USER}/profile/avatar-1.jpg`)).toBe(true);
    expect(isOwnAvatarPath(USER, `99999999-2222-4333-8444-555555555555/profile/avatar-1.jpg`)).toBe(false);
    expect(isOwnAvatarPath(USER, `${USER}/profile/../../x`)).toBe(false);
    expect(isOwnAvatarPath(USER, `${USER}/documents/a.pdf`)).toBe(false);
  });
  it('accepts only https external avatars and builds initials', () => {
    expect(isExternalAvatarUrl('https://lh3.googleusercontent.com/a/x')).toBe(true);
    expect(isExternalAvatarUrl('http://example.com/a.png')).toBe(false);
    expect(isExternalAvatarUrl('javascript:alert(1)')).toBe(false);
    expect(initialsFor('Asha Rao', null)).toBe('AR');
    expect(initialsFor(null, 'jane.doe@example.com')).toBe('JD');
    expect(initialsFor(null, null)).toBe('LL');
  });
});

describe('time zone boundaries', () => {
  // 20:00 UTC on 1 March is already 2 March in India but still 1 March in California.
  const evening = new Date('2026-03-01T20:00:00Z');

  it('computes today in the chosen zone, not the device zone', () => {
    expect(todayDateOnly('Asia/Kolkata', evening)).toBe('2026-03-02');
    expect(todayDateOnly('America/Los_Angeles', evening)).toBe('2026-03-01');
    expect(todayDateOnly('UTC', evening)).toBe('2026-03-01');
    expect(todayDateOnly('Pacific/Kiritimati', new Date('2026-12-31T10:30:00Z'))).toBe('2027-01-01');
  });

  it('falls back to the device calendar day for a missing or invalid zone', () => {
    const local = `${evening.getFullYear()}-${String(evening.getMonth() + 1).padStart(2, '0')}-${String(evening.getDate()).padStart(2, '0')}`;
    expect(todayDateOnly(null, evening)).toBe(local);
    expect(todayDateOnly('Not/AZone', evening)).toBe(local);
  });

  it('returns a device-local midnight for the zone calendar day', () => {
    const today = calendarToday('Asia/Kolkata', evening);
    expect([today.getFullYear(), today.getMonth() + 1, today.getDate(), today.getHours()]).toEqual([2026, 3, 2, 0]);
  });

  it('formats timestamps with time of day in the chosen zone', () => {
    expect(formatDateTimeForDisplay('2026-03-01T20:00:00Z', 'yyyy-mm-dd', 'Asia/Kolkata', 'en-US')).toBe('2026-03-02, 1:30 AM');
    expect(formatDateTimeForDisplay('2026-03-01T20:00:00Z', 'dd/mm/yyyy', 'UTC', 'en-US')).toBe('01/03/2026, 8:00 PM');
    expect(formatDateTimeForDisplay('2026-03-01', 'dd/mm/yyyy', 'Asia/Kolkata')).toBe('01/03/2026');
    expect(formatDateTimeForDisplay(null, 'system')).toBe('—');
  });
});

describe('warranty expiry display', () => {
  const evening = new Date('2026-03-01T20:00:00Z');

  it('treats the expiry date as the last covered day in the user zone', () => {
    expect(getWarrantyStatus('2026-03-01', calendarToday('America/Los_Angeles', evening))).toBe('expiring_soon');
    expect(remainingWarrantyDays('2026-03-01', calendarToday('America/Los_Angeles', evening))).toBe(0);
    expect(getWarrantyStatus('2026-03-01', calendarToday('Asia/Kolkata', evening))).toBe('expired');
    expect(remainingWarrantyDays('2026-03-01', calendarToday('Asia/Kolkata', evening))).toBe(-1);
  });

  it('crosses the 30-day threshold on the zone calendar, not the UTC clock', () => {
    expect(getWarrantyStatus('2026-04-01', calendarToday('America/Los_Angeles', evening))).toBe('active');
    expect(getWarrantyStatus('2026-04-01', calendarToday('Asia/Kolkata', evening))).toBe('expiring_soon');
  });

  it('shows the stored expiry date unchanged in every zone and format', () => {
    for (const zone of ['Pacific/Honolulu', 'UTC', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
      expect(formatDateForDisplay('2026-03-01', 'yyyy-mm-dd', zone)).toBe('2026-03-01');
      expect(formatDateForDisplay('2026-12-31', 'dd/mm/yyyy', zone)).toBe('31/12/2026');
    }
  });
});

describe('currency display', () => {
  it('keeps each record in its own currency whatever the preference', () => {
    for (const preferred of ['INR', 'USD', 'EUR', null]) {
      expect(formatAmountForDisplay(1000, 'INR', preferred, 'en-IN')).toEqual({ text: '₹1,000.00', assumed: false });
      expect(formatAmountForDisplay(12.5, 'EUR', preferred, 'en-US')).toEqual({ text: '€12.50', assumed: false });
    }
  });
  it('uses Indian digit grouping for INR in an Indian locale', () => {
    expect(formatAmountForDisplay(1234567.89, 'INR', null, 'en-IN').text).toBe('₹12,34,567.89');
  });
  it('uses Indian grouping for INR even when no locale is given (regression: dashboard showed ₹1,234,567.89)', () => {
    expect(formatAmountForDisplay(1234567.89, 'INR', null).text).toBe('₹12,34,567.89');
    expect(formatAmountForDisplay(146997.5, null, 'INR').text).toBe('₹1,46,997.50 (assumed)');
    expect(formatAmountForDisplay(1234567.89, 'USD', 'INR', 'en-US').text).toBe('$1,234,567.89');
  });

  it('labels a missing currency with the preference and marks it assumed', () => {
    expect(formatAmountForDisplay(499, null, 'INR', 'en-IN')).toEqual({ text: '₹499.00 (assumed)', assumed: true });
    expect(formatAmountForDisplay(499, 'XYZ1', 'INR', 'en-IN')).toEqual({ text: '₹499.00 (assumed)', assumed: true });
  });
  it('never changes the numeric value when the preference changes', () => {
    const inInr = formatAmountForDisplay(250, null, 'INR', 'en-US').text;
    const inUsd = formatAmountForDisplay(250, null, 'USD', 'en-US').text;
    expect(inInr).toContain('250');
    expect(inUsd).toContain('250');
  });
});
