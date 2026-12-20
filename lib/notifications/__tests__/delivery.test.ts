import { describe, expect, it } from '@jest/globals';
import {
  MAX_PUSH_ATTEMPTS, PUSH_TTL_SECONDS,
  classifyExpoReceipt, classifyExpoSend, classifyWebPushFailure, cronSecretProblem, expoPushRequest, isAllowedPushEndpoint,
  isExpoPushToken, nextDeliveryRetryAt, nextPushRetryAt, parseWebPushSubscription, pushMessage, redactDeliveryError,
  reminderCopy, selectPushTargets, summarizeDelivery, warrantyScanRange, type DeviceToken,
} from '../delivery';
import { buildReminderCandidates, localClock, reminderWindowOpen, type ReminderPreference } from '../scheduler';

declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;
const fs = require('fs') as { readFileSync: (p: string, e: string) => string };
const path = require('path') as { join: (...p: string[]) => string };
const root = path.join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const NOW = Date.parse('2026-12-13T10:00:00.000Z');
const minutesFromNow = (iso: string | null) => (iso === null ? null : (Date.parse(iso) - NOW) / 60_000);
const subscription = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => JSON.stringify({ endpoint, keys: { auth: 'auth-key', p256dh: 'p256dh-key' } });
const tokens: DeviceToken[] = [
  { id: 'android-1', platform: 'android', device_token: 'ExponentPushToken[aaaaaaaaaaaa]' },
  { id: 'ios-1', platform: 'ios', device_token: 'ExponentPushToken[bbbbbbbbbbbb]' },
  { id: 'web-1', platform: 'web', device_token: subscription() },
];

describe('reminder copy and payloads', () => {
  it('words upcoming, same-day and expired reminders with correct plurals', () => {
    expect(reminderCopy(30, 'Fridge')).toEqual({ reminderType: 'expiry_reminder', title: 'Warranty expiry coming up', body: 'Fridge warranty expires in 30 days.' });
    expect(reminderCopy(1, 'Fridge').body).toBe('Fridge warranty expires in 1 day.');
    expect(reminderCopy(0, 'Fridge')).toEqual({ reminderType: 'expiry_reminder', title: 'Warranty expires today', body: 'Fridge warranty expires today.' });
    expect(reminderCopy(-30, 'Fridge')).toEqual({ reminderType: 'expired_notice', title: 'Warranty follow-up', body: 'Fridge warranty expired 30 days ago.' });
    expect(reminderCopy(-1, null).body).toBe('A product warranty expired 1 day ago.');
  });

  it('strips control characters and caps product names', () => {
    expect(reminderCopy(7, 'TV\n\u0000Model').body).toBe('TV Model warranty expires in 7 days.');
    expect(reminderCopy(7, 'x'.repeat(500)).body.length).toBeLessThan(160);
    expect(reminderCopy(7, '   ').body).toBe('A product warranty expires in 7 days.');
  });

  it('keeps the product name out of push payloads and deep-links to the warranty', () => {
    const message = pushMessage({ id: 'log-1', warranty_id: 'w-1', title: 'Warranty expiry coming up' });
    expect(message).toEqual({ title: 'Warranty expiry coming up', body: 'Open LifeLedger to see which warranty needs attention.', url: '/warranty/w-1', tag: 'lifeledger-log-1', data: { notificationId: 'log-1', warrantyId: 'w-1' } });
    expect(message.url).not.toContain('(app)');
    const request = expoPushRequest('ExponentPushToken[aaaaaaaaaaaa]', message);
    expect(request).toMatchObject({ to: 'ExponentPushToken[aaaaaaaaaaaa]', channelId: 'default', ttl: PUSH_TTL_SECONDS, priority: 'high', sound: 'default', collapseId: 'lifeledger-log-1', data: { notificationId: 'log-1', warrantyId: 'w-1', url: '/warranty/w-1' } });
    expect(PUSH_TTL_SECONDS).toBe(86_400);
  });
});

describe('provider response classification', () => {
  it('classifies Expo send results', () => {
    expect(classifyExpoSend(200, { data: { status: 'ok', id: 'receipt-1' } })).toEqual({ outcome: 'delivered', error: null, receiptId: 'receipt-1' });
    expect(classifyExpoSend(200, { data: [{ status: 'ok', id: 'receipt-2' }] }).receiptId).toBe('receipt-2');
    expect(classifyExpoSend(200, { data: { status: 'error', details: { error: 'DeviceNotRegistered' } } }).outcome).toBe('invalid_token');
    expect(classifyExpoSend(200, { data: { status: 'error', details: { error: 'MessageRateExceeded' } } }).outcome).toBe('retryable');
    expect(classifyExpoSend(200, { data: { status: 'error', details: { error: 'MessageTooBig' } } }).outcome).toBe('permanent');
    expect(classifyExpoSend(200, null).outcome).toBe('retryable');
    expect(classifyExpoSend(429, null).outcome).toBe('retryable');
    expect(classifyExpoSend(503, null).outcome).toBe('retryable');
    expect(classifyExpoSend(400, { errors: [] }).outcome).toBe('permanent');
  });

  it('classifies Expo receipts', () => {
    expect(classifyExpoReceipt(undefined)).toBe('pending');
    expect(classifyExpoReceipt({ status: 'ok' })).toBe('ok');
    expect(classifyExpoReceipt({ status: 'error', details: { error: 'DeviceNotRegistered' } })).toBe('invalid_token');
    expect(classifyExpoReceipt({ status: 'error', details: { error: 'MismatchSenderId' } })).toBe('error');
  });

  it('classifies Web Push failures', () => {
    expect(classifyWebPushFailure(410).outcome).toBe('invalid_token');
    expect(classifyWebPushFailure(404).outcome).toBe('invalid_token');
    expect(classifyWebPushFailure(500, true).outcome).toBe('invalid_token');
    expect(classifyWebPushFailure(null).outcome).toBe('retryable');
    expect(classifyWebPushFailure(429).outcome).toBe('retryable');
    expect(classifyWebPushFailure(502).outcome).toBe('retryable');
    expect(classifyWebPushFailure(403).outcome).toBe('permanent');
    expect(classifyWebPushFailure(413).outcome).toBe('permanent');
  });
});

describe('device token validation', () => {
  it('accepts only well-formed Expo push tokens', () => {
    expect(isExpoPushToken('ExponentPushToken[aaaaaaaaaaaa]')).toBe(true);
    expect(isExpoPushToken('ExpoPushToken[abc-DEF_1234]')).toBe(true);
    expect(isExpoPushToken('ExponentPushToken[]')).toBe(false);
    expect(isExpoPushToken('fcm-raw-device-token')).toBe(false);
    expect(isExpoPushToken(`ExponentPushToken[${'a'.repeat(300)}]`)).toBe(false);
  });

  it('accepts only browser push services over HTTPS', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://user:pw@fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.example/x')).toBe(false);
  });

  it('parses stored Web Push subscriptions and rejects malformed ones', () => {
    expect(parseWebPushSubscription(subscription())).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { auth: 'auth-key', p256dh: 'p256dh-key' } });
    expect(parseWebPushSubscription('not json')).toBeNull();
    expect(parseWebPushSubscription(JSON.stringify({ endpoint: 'https://fcm.googleapis.com/x', keys: { auth: '' , p256dh: 'k' } }))).toBeNull();
    expect(parseWebPushSubscription(subscription('https://internal.example/hook'))).toBeNull();
    expect(parseWebPushSubscription('x'.repeat(9000))).toBeNull();
  });
});

describe('push targets and duplicate prevention', () => {
  it('sends only on channels the reminder allows', () => {
    expect(selectPushTargets({ channels: ['in_app'], tokens })).toEqual({ expo: [], web: [] });
    const both = selectPushTargets({ channels: ['in_app', 'native_push', 'web_push'], tokens });
    expect(both.expo.map((item) => item.id)).toEqual(['android-1', 'ios-1']);
    expect(both.web.map((item) => item.id)).toEqual(['web-1']);
    expect(selectPushTargets({ channels: ['web_push'], tokens }).expo).toEqual([]);
  });

  it('never re-sends to a device that already received the reminder', () => {
    const targets = selectPushTargets({ channels: ['native_push', 'web_push'], tokens, deliveredIds: ['android-1', 'web-1'] });
    expect([...targets.expo, ...targets.web].map((item) => item.id)).toEqual(['ios-1']);
  });

  it('limits a retry to devices that failed temporarily', () => {
    const targets = selectPushTargets({ channels: ['native_push', 'web_push'], tokens, retryOnlyIds: ['web-1'] });
    expect([...targets.expo, ...targets.web].map((item) => item.id)).toEqual(['web-1']);
    expect(selectPushTargets({ channels: ['native_push', 'web_push'], tokens, retryOnlyIds: [] })).toEqual({ expo: [], web: [] });
  });
});

describe('delivery summary and retries', () => {
  it('marks a reminder sent and schedules device retries only for temporary failures', () => {
    const summary = summarizeDelivery({
      channels: ['in_app', 'native_push', 'web_push'], pushAttempt: 1, now: NOW,
      results: [
        { deviceId: 'android-1', outcome: 'delivered', error: null, receiptId: 'r-1' },
        { deviceId: 'ios-1', outcome: 'retryable', error: 'Expo push returned HTTP 503.' },
        { deviceId: 'web-1', outcome: 'invalid_token', error: 'Web Push subscription has expired.' },
      ],
    });
    expect(summary.status).toBe('sent');
    expect(summary.deliveredDeviceIds).toEqual(['android-1']);
    expect(summary.retryDeviceIds).toEqual(['ios-1']);
    expect(minutesFromNow(summary.pushRetryAt)).toBe(10);
    expect(summary.invalidDeviceIds).toEqual(['web-1']);
    expect(summary.receipts).toEqual([{ receiptId: 'r-1', deviceTokenId: 'android-1' }]);
    expect(summary.lastError).toContain('HTTP 503');
  });

  it('does not retry permanent failures or dead tokens', () => {
    const summary = summarizeDelivery({ channels: ['in_app', 'native_push'], pushAttempt: 1, now: NOW, results: [
      { deviceId: 'android-1', outcome: 'permanent', error: 'Expo push error: MessageTooBig.' },
      { deviceId: 'ios-1', outcome: 'invalid_token', error: 'Expo device token is no longer registered.' },
    ] });
    expect(summary.retryDeviceIds).toEqual([]);
    expect(summary.pushRetryAt).toBeNull();
    expect(summary.status).toBe('sent');
  });

  it('keeps earlier deliveries and stops device retries after the push attempt limit', () => {
    const summary = summarizeDelivery({ channels: ['native_push'], pushAttempt: MAX_PUSH_ATTEMPTS, now: NOW, previouslyDelivered: ['android-1'], results: [
      { deviceId: 'ios-1', outcome: 'retryable', error: 'Expo push request failed.' },
    ] });
    expect(summary.deliveredDeviceIds).toEqual(['android-1']);
    expect(summary.status).toBe('sent');
    expect(summary.retryDeviceIds).toEqual([]);
    expect(summary.pushRetryAt).toBeNull();
  });

  it('reports failure only when nothing reached the user', () => {
    expect(summarizeDelivery({ channels: ['native_push'], pushAttempt: 1, now: NOW, results: [{ deviceId: 'ios-1', outcome: 'retryable', error: 'x' }] }).status).toBe('failed');
    expect(summarizeDelivery({ channels: ['native_push'], pushAttempt: 1, now: NOW, results: [] }).status).toBe('failed');
    expect(summarizeDelivery({ channels: ['in_app'], pushAttempt: 1, now: NOW, results: [] }).status).toBe('sent');
  });

  it('backs off whole-row and device retries and then stops', () => {
    expect([1, 2, 3, 4].map((attempt) => minutesFromNow(nextDeliveryRetryAt(attempt, NOW)))).toEqual([5, 10, 20, 40]);
    expect(nextDeliveryRetryAt(5, NOW)).toBeNull();
    expect([1, 2, 3].map((attempt) => minutesFromNow(nextPushRetryAt(attempt, NOW)))).toEqual([10, 30, 90]);
    expect(nextPushRetryAt(MAX_PUSH_ATTEMPTS, NOW)).toBeNull();
  });

  it('redacts tokens, URLs and opaque values from stored or logged errors', () => {
    const text = redactDeliveryError(`failed for ExponentPushToken[abcdefgh1234] at https://fcm.googleapis.com/fcm/send/secret key=${'k'.repeat(64)}`);
    expect(text).not.toContain('abcdefgh1234');
    expect(text).not.toContain('fcm.googleapis.com');
    expect(text).not.toContain('k'.repeat(64));
    expect(redactDeliveryError('e'.repeat(5000)).length).toBeLessThanOrEqual(1000);
  });
});

describe('scan range and configuration', () => {
  it('covers the longest configured reminder and follow-up with a day of margin', () => {
    const now = new Date('2026-12-13T10:00:00.000Z');
    expect(warrantyScanRange(now, [{ reminder_days: [30, 15, 7, 1, 0], expired_follow_up_days: 30 }])).toEqual({ from: '2026-11-12', to: '2027-01-13' });
    expect(warrantyScanRange(now, [{ reminder_days: [7], expired_follow_up_days: null }, { reminder_days: [90], expired_follow_up_days: 7 }])).toEqual({ from: '2026-12-05', to: '2027-03-14' });
    expect(warrantyScanRange(now, [])).toEqual({ from: '2026-12-12', to: '2026-12-14' });
  });

  it('treats a missing or short cron secret as misconfiguration', () => {
    expect(cronSecretProblem(null)).toMatch(/not set/);
    expect(cronSecretProblem('')).toMatch(/not set/);
    expect(cronSecretProblem('short-secret')).toMatch(/at least 32/);
    expect(cronSecretProblem('x'.repeat(32))).toBeNull();
  });
});

describe('time zone scheduling', () => {
  const preference: ReminderPreference = { enabled: true, warranty_reminders_enabled: true, reminder_days: [30, 15, 7, 1, 0], expired_follow_up_days: 30, notification_channels: ['in_app'] };

  it('uses each user\'s own calendar day for the same UTC instant', () => {
    const now = new Date('2026-12-13T04:00:00.000Z');
    const kolkata = localClock(now, 'Asia/Kolkata');
    const losAngeles = localClock(now, 'America/Los_Angeles');
    expect(kolkata).toMatchObject({ date: '2026-12-13', hour: 9 });
    expect(losAngeles).toMatchObject({ date: '2026-12-12', hour: 20 });
    expect(reminderWindowOpen(kolkata)).toBe(true);
    expect(reminderWindowOpen(losAngeles)).toBe(true);
    // A warranty expiring on 2026-12-14 is "1 day away" in Kolkata and "2 days away" in Los Angeles.
    expect(buildReminderCandidates('w', '2026-12-14', kolkata.date, preference).map((item) => item.key)).toEqual(['expiry:1']);
    expect(buildReminderCandidates('w', '2026-12-14', losAngeles.date, preference)).toEqual([]);
  });

  it('keeps the window closed before 09:00 local time', () => {
    const clock = localClock(new Date('2026-12-13T03:00:00.000Z'), 'Asia/Kolkata');
    expect(clock.hour).toBe(8);
    expect(reminderWindowOpen(clock)).toBe(false);
  });
});

describe('process-warranty-reminders function (static checks)', () => {
  const source = read('supabase', 'functions', 'process-warranty-reminders', 'index.ts');

  it('validates the cron secret strength and header before creating the service-role client', () => {
    const secretCheck = source.indexOf('cronSecretProblem(config.cronSecret)');
    const headerCheck = source.indexOf("verifySharedSecret(request.headers.get('x-cron-secret'), config.cronSecret)");
    const adminCreated = source.indexOf('const admin = createAdmin(config)');
    expect(secretCheck).toBeGreaterThan(0);
    expect(headerCheck).toBeGreaterThan(secretCheck);
    expect(adminCreated).toBeGreaterThan(headerCheck);
  });

  it('creates reminders idempotently and claims rows with conditional updates', () => {
    expect(source).toMatch(/onConflict: 'warranty_id,reminder_key,warranty_expiry_date', ignoreDuplicates: true/);
    expect(source).toMatch(/\.eq\('id', row\.id\)\.eq\('status', row\.status\)\.eq\('attempts', row\.attempts\)/);
    expect(source).toMatch(/\.eq\('id', row\.id\)\.eq\('status', 'sent'\)\.eq\('push_attempts', row\.push_attempts\)/);
  });

  it('re-checks ownership and preferences before every send', () => {
    expect(source).toMatch(/\.eq\('id', row\.warranty_id\)\.eq\('user_id', row\.user_id\)/);
    expect(source).toMatch(/canDeliverReminder\(/);
    expect(source).toMatch(/\.from\('device_tokens'\)\.delete\(\)\.eq\('id', result\.deviceId\)\.eq\('user_id', row\.user_id\)/);
  });

  it('reports receipt-check attempts separately from successful checks and failures', () => {
    expect(source).toMatch(/receiptCheckAttempts:\s*number/);
    expect(source).toMatch(/receiptCheckFailures:\s*number/);
    expect(source).toMatch(/stats\.receiptCheckAttempts \+= 1/);
    expect(source).toMatch(/stats\.receiptCheckFailures \+= 1/);
    expect(source).toMatch(/if \(updateError\) throw new Error\(`Receipt results could not be saved:/);
    expect(source).toMatch(/receipt_retry_schedule_failed/);
  });

  it('gives receipts from a push retry a fresh set of receipt checks', () => {
    // Without the reset, a row that already used its 3 checks would drop the retry's receipts unchecked.
    expect(source).toMatch(/provider_receipts: \[\.\.\.previousReceipts, \.\.\.summary\.receipts\]/);
    expect(source).toMatch(/\.\.\.\(summary\.receipts\.length \? \{ receipt_check_attempts: 0 \} : \{\}\)/);
  });

  it('logs only redacted errors and never tokens, subscriptions or secrets', () => {
    const logCalls = source.match(/console\.\w+\([^;]*;/g) ?? [];
    expect(logCalls.length).toBeGreaterThan(0);
    for (const call of logCalls) expect(call).not.toMatch(/device_token|subscription|serviceRoleKey|cronSecret|expoAccessToken|VapidKeys/i);
    expect(source).toMatch(/redactDeliveryError\(/);
    expect(source).not.toMatch(/json\([^)]*(serviceRoleKey|cronSecret)/);
  });

  it('uses a 24 hour push TTL', () => {
    expect(source).toMatch(/ttl: PUSH_TTL_SECONDS/);
    expect(source).not.toMatch(/ttl: 3600/);
  });
});

describe('warranty reminder cron SQL', () => {
  const sql = read('supabase', 'schedules', 'warranty-reminders.sql');
  const active = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

  it('reads every credential from Vault and hardcodes none', () => {
    for (const name of ['lifeledger_supabase_url', 'lifeledger_publishable_key', 'lifeledger_warranty_cron_secret']) {
      expect(active).toContain(`where name = '${name}'`);
    }
    expect(sql).not.toMatch(/service_role|serviceRole|sb_secret_|eyJ[A-Za-z0-9_-]{10,}/);
    expect(sql).not.toMatch(/https:\/\/[a-z0-9]{20}\.supabase\.co/);
  });

  it('only schedules and inspects when run as a whole; destructive and placeholder statements stay commented', () => {
    expect(active).toMatch(/select cron\.schedule\(\s*'lifeledger-process-warranty-reminders',\s*'\*\/15 \* \* \* \*'/);
    expect(active).toMatch(/timeout_milliseconds := 120000/);
    expect(active).not.toMatch(/cron\.unschedule|cron\.alter_job|vault\.create_secret|vault\.update_secret/);
    expect(sql).toMatch(/-- select cron\.unschedule\('lifeledger-process-warranty-reminders'\);/);
    expect(sql).toMatch(/-- select cron\.alter_job\(/);
    expect(sql).toMatch(/-- select vault\.create_secret\(/);
  });

  it('checks Vault secrets by name and length without selecting their values', () => {
    expect(active).toMatch(/length\(decrypted_secret\) as value_length/);
    expect(active).not.toMatch(/select\s+name,\s*decrypted_secret\b/);
  });
});

describe('native push token refresh respects "Unregister this device"', () => {
  const registration = read('lib', 'notifications', 'registration.ts');
  const watcher = registration.slice(registration.indexOf('export function watchNativePushTokenRefresh'));

  it('only re-registers a device that is still opted in (has a saved token)', () => {
    const guard = watcher.indexOf('if (!(await getSavedToken())) return;');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(watcher.indexOf('registerDeviceToken('));
  });

  it('unregistering clears the saved token that the watcher checks', () => {
    expect(registration).toMatch(/if \(!removed\.error\) await clearSavedToken\(\);/);
  });
});

describe('native push watcher survives Expo Go (addPushTokenListener throwing)', () => {
  const registration = read('lib', 'notifications', 'registration.ts');
  const watcher = registration.slice(registration.indexOf('export function watchNativePushTokenRefresh'));

  it('wraps addPushTokenListener in try/catch and returns null if it throws', () => {
    expect(watcher).toMatch(/try \{\s*subscription = Notifications\.addPushTokenListener/);
    const guardStart = watcher.indexOf('try {');
    const catchReturn = watcher.indexOf('return null;', guardStart);
    expect(catchReturn).toBeGreaterThan(guardStart);
  });
});
