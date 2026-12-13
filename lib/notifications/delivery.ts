/**
 * Pure delivery decisions for warranty reminders: reminder copy, push payloads, provider response
 * classification, per-device retry bookkeeping and the warranty scan range.
 *
 * Dependency-free so the `process-warranty-reminders` Edge Function (Deno) and Jest can both import it.
 * Nothing here performs I/O, reads secrets or logs.
 */

/** Delivery attempts for a reminder row before it is left as permanently failed. */
export const MAX_DELIVERY_ATTEMPTS = 5;
/** Push retries for devices that failed temporarily after the in-app reminder was already recorded. */
export const MAX_PUSH_ATTEMPTS = 4;
/** Push services keep an undelivered reminder this long (offline phone or browser). */
export const PUSH_TTL_SECONDS = 24 * 60 * 60;
/** A row stuck in "processing" longer than this is released for another attempt. */
export const STALE_PROCESSING_MINUTES = 10;
/** Minimum length of WARRANTY_REMINDER_CRON_SECRET; shorter values are treated as misconfiguration. */
export const MIN_CRON_SECRET_LENGTH = 32;
/** Rows claimed per batch and the processing time budget for one invocation. */
export const DELIVERY_BATCH_SIZE = 100;
export const RUN_TIME_BUDGET_MS = 90_000;

export type Channel = 'in_app' | 'native_push' | 'web_push';
export type DeviceToken = { id: string; platform: string; device_token: string };
export type DeliveryOutcome = 'delivered' | 'invalid_token' | 'retryable' | 'permanent';
export type DeviceResult = { deviceId: string; outcome: DeliveryOutcome; error: string | null; receiptId?: string };

// ---------------------------------------------------------------------------------------------
// Reminder copy and payloads
// ---------------------------------------------------------------------------------------------

/**
 * Text stored in the user's private in-app history. Push payloads (below) never carry the product
 * name, because they pass through Expo, Google, Apple and browser push services.
 */
export function reminderCopy(daysBefore: number, productName: string | null | undefined): { reminderType: 'expiry_reminder' | 'expired_notice'; title: string; body: string } {
  const product = cleanProductName(productName);
  if (daysBefore < 0) {
    const days = Math.abs(daysBefore);
    return { reminderType: 'expired_notice', title: 'Warranty follow-up', body: `${product} warranty expired ${days} ${days === 1 ? 'day' : 'days'} ago.` };
  }
  if (daysBefore === 0) return { reminderType: 'expiry_reminder', title: 'Warranty expires today', body: `${product} warranty expires today.` };
  return { reminderType: 'expiry_reminder', title: 'Warranty expiry coming up', body: `${product} warranty expires in ${daysBefore} ${daysBefore === 1 ? 'day' : 'days'}.` };
}

function cleanProductName(value: string | null | undefined): string {
  // Control characters are removed and length is capped so a product name cannot bloat or break a row.
  // deno-lint-ignore no-control-regex
  const text = (value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return text || 'A product';
}

export type PushMessage = { title: string; body: string; url: string; tag: string; data: { notificationId: string; warrantyId: string } };

/**
 * Generic push payload. The deep link omits the "(app)" route group because Expo Router leaves groups
 * out of browser paths; native taps use `data.warrantyId`.
 */
export function pushMessage(log: { id: string; warranty_id: string; title: string | null }): PushMessage {
  return {
    title: log.title ?? 'Warranty reminder',
    body: 'Open LifeLedger to see which warranty needs attention.',
    url: `/warranty/${log.warranty_id}`,
    tag: `lifeledger-${log.id}`,
    data: { notificationId: log.id, warrantyId: log.warranty_id },
  };
}

/** Body for the Expo push API (one message). */
export function expoPushRequest(token: string, message: PushMessage): Record<string, unknown> {
  return {
    to: token, title: message.title, body: message.body, sound: 'default', priority: 'high',
    channelId: 'default', ttl: PUSH_TTL_SECONDS, collapseId: message.tag,
    data: { ...message.data, url: message.url },
  };
}

// ---------------------------------------------------------------------------------------------
// Provider response classification
// ---------------------------------------------------------------------------------------------

/** Expo ticket errors that mean the token itself is dead and should be deleted. */
const EXPO_INVALID = new Set(['DeviceNotRegistered']);
/** Expo ticket errors worth retrying later. */
const EXPO_RETRYABLE = new Set(['MessageRateExceeded']);

/**
 * Classifies one Expo push send. `payload` is the parsed JSON response or null when the body was not
 * JSON. A missing ticket on a 2xx response is retried; 429/5xx are retried; other 4xx are permanent.
 */
export function classifyExpoSend(httpStatus: number, payload: unknown): { outcome: DeliveryOutcome; error: string | null; receiptId?: string } {
  const raw = (payload as { data?: unknown } | null)?.data;
  const ticket = (Array.isArray(raw) ? raw[0] : raw) as { status?: unknown; id?: unknown; details?: { error?: unknown } } | undefined;
  if (httpStatus === 429 || httpStatus >= 500) return { outcome: 'retryable', error: `Expo push returned HTTP ${httpStatus}.` };
  if (httpStatus < 200 || httpStatus >= 300) return { outcome: 'permanent', error: `Expo push returned HTTP ${httpStatus}.` };
  if (!ticket || typeof ticket.status !== 'string') return { outcome: 'retryable', error: 'Expo did not return a push ticket.' };
  if (ticket.status === 'ok') return { outcome: 'delivered', error: null, receiptId: typeof ticket.id === 'string' ? ticket.id : undefined };
  const code = typeof ticket.details?.error === 'string' ? ticket.details.error : 'Unknown';
  if (EXPO_INVALID.has(code)) return { outcome: 'invalid_token', error: 'Expo device token is no longer registered.' };
  if (EXPO_RETRYABLE.has(code)) return { outcome: 'retryable', error: `Expo push error: ${code}.` };
  return { outcome: 'permanent', error: `Expo push error: ${code}.` };
}

/** Classifies an Expo push receipt (checked ~15 minutes after sending). */
export function classifyExpoReceipt(receipt: { status?: string; details?: { error?: string } } | undefined): 'ok' | 'invalid_token' | 'error' | 'pending' {
  if (!receipt) return 'pending';
  if (receipt.status === 'ok') return 'ok';
  return receipt.details?.error && EXPO_INVALID.has(receipt.details.error) ? 'invalid_token' : 'error';
}

/**
 * Classifies a Web Push failure. 404/410 mean the browser subscription is gone; 429/5xx and network
 * errors (status null) are retried; 400/401/403/413 are permanent (bad payload or VAPID mismatch).
 */
export function classifyWebPushFailure(httpStatus: number | null, gone = false): { outcome: DeliveryOutcome; error: string } {
  if (gone || httpStatus === 404 || httpStatus === 410) return { outcome: 'invalid_token', error: 'Web Push subscription has expired.' };
  if (httpStatus === null) return { outcome: 'retryable', error: 'Web Push request failed.' };
  if (httpStatus === 429 || httpStatus >= 500) return { outcome: 'retryable', error: `Web Push returned HTTP ${httpStatus}.` };
  return { outcome: 'permanent', error: `Web Push returned HTTP ${httpStatus}.` };
}

// ---------------------------------------------------------------------------------------------
// Device tokens
// ---------------------------------------------------------------------------------------------

export type WebPushSubscription = { endpoint: string; keys: { auth: string; p256dh: string } };

/** Browser push services accepted as Web Push endpoints (HTTPS, default port, no credentials). */
export function isAllowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return host === 'fcm.googleapis.com' || host === 'web.push.apple.com' ||
      host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') ||
      /^wns[0-9a-z-]*\.notify\.windows\.com$/.test(host);
  } catch { return false; }
}

/** Parses a stored browser subscription; null when it is malformed or points at an unknown service. */
export function parseWebPushSubscription(token: string): WebPushSubscription | null {
  if (typeof token !== 'string' || token.length > 8192) return null;
  try {
    const value = JSON.parse(token) as Partial<WebPushSubscription> | null;
    const keys = value?.keys;
    if (!value || typeof value.endpoint !== 'string' || !keys || typeof keys.auth !== 'string' || typeof keys.p256dh !== 'string') return null;
    if (!keys.auth || !keys.p256dh || !isAllowedPushEndpoint(value.endpoint)) return null;
    return { endpoint: value.endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } };
  } catch { return null; }
}

/** Expo push tokens look like `ExponentPushToken[...]` or `ExpoPushToken[...]`. */
export function isExpoPushToken(token: string): boolean {
  return typeof token === 'string' && token.length <= 255 && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(token);
}

/**
 * Devices that should receive this attempt: only on channels the user still allows, never a device
 * that already received this reminder, and (on a retry) only devices that failed temporarily before.
 */
export function selectPushTargets(input: {
  channels: readonly string[];
  tokens: readonly DeviceToken[];
  deliveredIds?: readonly string[];
  retryOnlyIds?: readonly string[] | null;
}): { expo: DeviceToken[]; web: DeviceToken[] } {
  const delivered = new Set(input.deliveredIds ?? []);
  const only = input.retryOnlyIds ? new Set(input.retryOnlyIds) : null;
  const eligible = input.tokens.filter((token) => !delivered.has(token.id) && (!only || only.has(token.id)));
  return {
    expo: input.channels.includes('native_push') ? eligible.filter((token) => token.platform === 'android' || token.platform === 'ios') : [],
    web: input.channels.includes('web_push') ? eligible.filter((token) => token.platform === 'web') : [],
  };
}

// ---------------------------------------------------------------------------------------------
// Attempt bookkeeping
// ---------------------------------------------------------------------------------------------

/** Backoff for whole-row retries: 5, 10, 20, 40 minutes; null once attempts are exhausted. */
export function nextDeliveryRetryAt(attempt: number, now = Date.now()): string | null {
  if (attempt >= MAX_DELIVERY_ATTEMPTS) return null;
  const delayMinutes = Math.min(60, 2 ** Math.max(0, attempt - 1) * 5);
  return new Date(now + delayMinutes * 60_000).toISOString();
}

/** Backoff for device-level push retries: 10, 30, 90 minutes; null once push attempts are exhausted. */
export function nextPushRetryAt(pushAttempt: number, now = Date.now()): string | null {
  if (pushAttempt >= MAX_PUSH_ATTEMPTS) return null;
  const delayMinutes = 10 * 3 ** Math.max(0, pushAttempt - 1);
  return new Date(now + delayMinutes * 60_000).toISOString();
}

export type DeliverySummary = {
  /** 'sent' once the reminder reached the user somewhere (in-app history or a device); otherwise 'failed'. */
  status: 'sent' | 'failed';
  deliveredDeviceIds: string[];
  /** Devices to retry later (temporary failures only). Empty when nothing should be retried. */
  retryDeviceIds: string[];
  pushRetryAt: string | null;
  invalidDeviceIds: string[];
  receipts: Array<{ receiptId: string; deviceTokenId: string }>;
  lastError: string | null;
};

/**
 * Combines per-device results into the row update. In-app history counts as reaching the user, so a
 * reminder is not re-created or re-sent to devices that already got it; temporary push failures are
 * retried per device instead. Permanent failures and dead tokens are never retried.
 */
export function summarizeDelivery(input: {
  channels: readonly string[];
  results: readonly DeviceResult[];
  previouslyDelivered?: readonly string[];
  pushAttempt: number;
  now?: number;
}): DeliverySummary {
  const now = input.now ?? Date.now();
  const delivered = [...new Set([...(input.previouslyDelivered ?? []), ...input.results.filter((item) => item.outcome === 'delivered').map((item) => item.deviceId)])];
  const retryable = input.results.filter((item) => item.outcome === 'retryable').map((item) => item.deviceId);
  const pushRetryAt = retryable.length ? nextPushRetryAt(input.pushAttempt, now) : null;
  const errors = [...new Set(input.results.filter((item) => item.error && item.outcome !== 'delivered').map((item) => item.error as string))];
  const reachedUser = input.channels.includes('in_app') || delivered.length > 0;
  return {
    status: reachedUser ? 'sent' : 'failed',
    deliveredDeviceIds: delivered,
    retryDeviceIds: pushRetryAt ? retryable : [],
    pushRetryAt,
    invalidDeviceIds: input.results.filter((item) => item.outcome === 'invalid_token').map((item) => item.deviceId),
    receipts: input.results.filter((item) => item.receiptId).map((item) => ({ receiptId: item.receiptId as string, deviceTokenId: item.deviceId })),
    lastError: errors.length ? truncate(errors.join('; ')) : null,
  };
}

function truncate(text: string): string {
  return text.length > 1000 ? `${text.slice(0, 997)}...` : text;
}

/**
 * Removes push tokens, subscription endpoints and long opaque values from an error message before it
 * is stored in `last_error` or written to function logs.
 */
export function redactDeliveryError(message: string): string {
  return truncate(message
    .replace(/Expo(nent)?PushToken\[[^\]]*\]/g, 'ExpoPushToken[redacted]')
    .replace(/https?:\/\/[^\s"']+/g, '[url]')
    .replace(/[A-Za-z0-9_-]{40,}/g, '[redacted]'));
}

// ---------------------------------------------------------------------------------------------
// Scheduling range and configuration
// ---------------------------------------------------------------------------------------------

/**
 * Expiry-date range to scan so every configured reminder (up to 365 days before) and follow-up (up to
 * 365 days after) is found, with one day of margin either side for time zones ahead of or behind UTC.
 */
export function warrantyScanRange(now: Date, preferences: ReadonlyArray<{ reminder_days: readonly number[]; expired_follow_up_days: number | null }>): { from: string; to: string } {
  const maxBefore = Math.min(365, Math.max(0, ...preferences.flatMap((item) => item.reminder_days.filter((day) => Number.isInteger(day)))));
  const maxAfter = Math.min(365, Math.max(0, ...preferences.map((item) => item.expired_follow_up_days ?? 0)));
  const day = 86_400_000;
  return {
    from: new Date(now.getTime() - (maxAfter + 1) * day).toISOString().slice(0, 10),
    to: new Date(now.getTime() + (maxBefore + 1) * day).toISOString().slice(0, 10),
  };
}

/** Rejects a missing or weak cron secret so the function never runs with guessable authorization. */
export function cronSecretProblem(secret: string | null | undefined): string | null {
  if (!secret) return 'WARRANTY_REMINDER_CRON_SECRET is not set.';
  if (secret.length < MIN_CRON_SECRET_LENGTH) return `WARRANTY_REMINDER_CRON_SECRET must be at least ${MIN_CRON_SECRET_LENGTH} characters.`;
  return null;
}
