import { createClient } from 'npm:@supabase/supabase-js@2';
import * as webpush from 'jsr:@negrel/webpush@0.5.0';
import { buildReminderCandidates, canDeliverReminder, localClock, reminderWindowOpen, type ReminderPreference } from '../../../lib/notifications/scheduler.ts';
import {
  DELIVERY_BATCH_SIZE, MAX_DELIVERY_ATTEMPTS, MAX_PUSH_ATTEMPTS, PUSH_TTL_SECONDS, RUN_TIME_BUDGET_MS, STALE_PROCESSING_MINUTES,
  classifyExpoReceipt, classifyExpoSend, classifyWebPushFailure, cronSecretProblem, expoPushRequest, isExpoPushToken,
  nextDeliveryRetryAt, parseWebPushSubscription, pushMessage, redactDeliveryError, reminderCopy, selectPushTargets,
  summarizeDelivery, warrantyScanRange,
  type DeviceResult, type DeviceToken, type PushMessage, type WebPushSubscription,
} from '../../../lib/notifications/delivery.ts';
import { loadNotificationServerConfig, type NotificationServerConfig } from '../_shared/notification-config.ts';
import { verifySharedSecret } from '../../../lib/security/shared-secret.ts';

/**
 * Scheduled warranty reminder processor. Called every 15 minutes by pg_cron (see
 * supabase/schedules/warranty-reminders.sql) with the `x-cron-secret` header.
 *
 * Each run:
 *  1. checks Expo push receipts from earlier sends and removes tokens Expo reports as unregistered;
 *  2. creates reminder rows for every user whose local reminder window is open (idempotent: a unique
 *     index on warranty, reminder key and expiry date makes a second insert a no-op);
 *  3. delivers due rows (claimed with a conditional update so concurrent runs never double-send);
 *  4. retries push only for devices that failed temporarily, never for devices that already got it.
 *
 * Logs contain counts and redacted error text only: never tokens, subscriptions, product names or secrets.
 */

const createAdmin = (config: NotificationServerConfig) => createClient(config.supabaseUrl, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
type Admin = ReturnType<typeof createAdmin>;
type WarrantyRow = { id: string; user_id: string; expiry_date: string | null; status: string; product: { product_name: string } | null };
type Preferences = ReminderPreference & { user_id: string };
type ReceiptLink = { receiptId: string; deviceTokenId: string };
type LogRow = {
  id: string; user_id: string; warranty_id: string; reminder_key: string | null; warranty_expiry_date: string | null;
  title: string | null; channels: string[] | null; status: string; attempts: number;
  delivered_device_ids: string[] | null; push_retry_device_ids: string[] | null; push_attempts: number;
  provider_receipts: unknown; receipt_check_at: string | null;
};
type Stats = {
  // A receipt check is one Expo getReceipts request for a notification log row. `receiptsChecked`
  // counts rows whose result was fetched and persisted; attempts/failures expose provider and DB errors.
  receiptsChecked: number; receiptCheckAttempts: number; receiptCheckFailures: number;
  scheduled: number; delivered: number; cancelled: number; failed: number;
  pushRetried: number; pushRetryCancelled: number; devicesDelivered: number; devicesRetrying: number;
  invalidTokensRemoved: number; budgetExhausted: boolean;
};

const LOG_COLUMNS = 'id,user_id,warranty_id,reminder_key,warranty_expiry_date,title,channels,status,attempts,delivered_device_ids,push_retry_device_ids,push_attempts,provider_receipts,receipt_check_at';
const RECEIPT_DELAY_MS = 15 * 60_000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const log = (event: string, details: Record<string, unknown> = {}) => console.log(JSON.stringify({ fn: 'process-warranty-reminders', event, ...details }));
const logError = (event: string, error: unknown) => console.error(JSON.stringify({ fn: 'process-warranty-reminders', event, error: redactDeliveryError(error instanceof Error ? error.message : String(error)) }));

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const serverConfig = loadNotificationServerConfig();
  if (!serverConfig.config) {
    // Names only, never values.
    log('config_missing', { missing: serverConfig.missing });
    return json({ error: 'Server configuration is incomplete. Check the Edge Function logs.' }, 500);
  }
  const config = serverConfig.config;
  const secretProblem = cronSecretProblem(config.cronSecret);
  if (secretProblem) {
    log('config_invalid', { problem: secretProblem });
    return json({ error: 'Server configuration is incomplete. Check the Edge Function logs.' }, 500);
  }
  // Constant-time check; missing, empty or oversized headers are rejected without revealing the secret's length.
  // Authorization happens before the service-role client exists.
  if (!verifySharedSecret(request.headers.get('x-cron-secret'), config.cronSecret)) {
    log('unauthorized');
    return json({ error: 'Unauthorized.' }, 401);
  }

  const admin = createAdmin(config);
  const startedAt = Date.now();
  const runAt = new Date(startedAt);
  const deadline = startedAt + RUN_TIME_BUDGET_MS;
  const sender = new PushSender(config);
  const stats: Stats = { receiptsChecked: 0, receiptCheckAttempts: 0, receiptCheckFailures: 0, scheduled: 0, delivered: 0, cancelled: 0, failed: 0, pushRetried: 0, pushRetryCancelled: 0, devicesDelivered: 0, devicesRetrying: 0, invalidTokensRemoved: 0, budgetExhausted: false };

  try {
    stats.receiptsChecked = await checkExpoReceipts(admin, config, stats);
    stats.scheduled = await scheduleReminders(admin, runAt);
    await releaseStaleClaims(admin);
    await deliverDueReminders(admin, sender, stats, deadline);
    await retryFailedPushes(admin, sender, stats, deadline);
    log('run_complete', { ...stats, durationMs: Date.now() - startedAt });
    return json(stats);
  } catch (error) {
    logError('run_failed', error);
    return json({ error: 'Reminder processing failed. Check the Edge Function logs.' }, 500);
  }
});

// ---------------------------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------------------------

async function scheduleReminders(admin: Admin, runAt: Date): Promise<number> {
  const preferenceRows = await loadAllPreferences(admin);
  const active = preferenceRows.filter((item) => item.enabled && item.warranty_reminders_enabled);
  if (!active.length) return 0;
  const preferences = new Map(active.map((item) => [item.user_id, item]));
  const warranties = await loadReminderWarranties(admin, warrantyScanRange(runAt, active));
  const now = runAt.toISOString();

  const rows = warranties.flatMap((warranty) => {
    if (!warranty.expiry_date) return [];
    const preference = preferences.get(warranty.user_id);
    if (!preference) return [];
    // Each user's reminders follow their own calendar day, starting at the configured local hour.
    const clock = localClock(runAt, preference.timezone);
    if (!reminderWindowOpen(clock)) return [];
    return buildReminderCandidates(warranty.id, warranty.expiry_date, clock.date, preference).map((candidate) => {
      const copy = reminderCopy(candidate.daysBefore, warranty.product?.product_name);
      return {
        user_id: warranty.user_id, warranty_id: warranty.id, reminder_type: copy.reminderType,
        reminder_key: candidate.key, warranty_expiry_date: candidate.expiryDate, scheduled_at: now, status: 'scheduled',
        title: copy.title, body: copy.body, channels: preference.notification_channels,
      };
    });
  });

  let created = 0;
  for (let index = 0; index < rows.length; index += 500) {
    // ignoreDuplicates: a reminder that already exists (from an earlier run) is left untouched.
    const { data, error } = await admin.from('notification_logs')
      .upsert(rows.slice(index, index + 500), { onConflict: 'warranty_id,reminder_key,warranty_expiry_date', ignoreDuplicates: true })
      .select('id');
    if (error) throw new Error(`schedule insert failed: ${error.message}`);
    created += data?.length ?? 0;
  }
  return created;
}

async function loadReminderWarranties(admin: Admin, range: { from: string; to: string }): Promise<WarrantyRow[]> {
  const rows: WarrantyRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from('warranties').select('id,user_id,expiry_date,status,product:products(product_name)')
      .not('expiry_date', 'is', null).neq('status', 'cancelled').gte('expiry_date', range.from).lte('expiry_date', range.to)
      .order('id').range(offset, offset + 999);
    if (error) throw new Error(`warranty scan failed: ${error.message}`);
    const page = (data ?? []) as unknown as WarrantyRow[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function loadAllPreferences(admin: Admin): Promise<Preferences[]> {
  const rows: Preferences[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from('notification_preferences')
      .select('user_id,enabled,warranty_reminders_enabled,reminder_days,expired_follow_up_days,notification_channels,timezone')
      .order('user_id').range(offset, offset + 999);
    if (error) throw new Error(`preference scan failed: ${error.message}`);
    const page = (data ?? []) as unknown as Preferences[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

/** A run that stopped mid-delivery leaves rows in "processing"; release them for another attempt. */
async function releaseStaleClaims(admin: Admin): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_PROCESSING_MINUTES * 60_000).toISOString();
  const { error } = await admin.from('notification_logs')
    .update({ status: 'failed', processing_started_at: null, next_attempt_at: new Date().toISOString(), last_error: 'A previous delivery attempt did not finish.' })
    .eq('status', 'processing').lt('processing_started_at', cutoff);
  if (error) throw new Error(`stale release failed: ${error.message}`);
}

// ---------------------------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------------------------

/** Re-reads ownership, the warranty and preferences right before sending, so nothing stale is delivered. */
async function loadDeliveryContext(admin: Admin, row: LogRow): Promise<{ ok: false } | { ok: true; deliverable: boolean; channels: string[]; tokens: DeviceToken[] }> {
  const [warrantyResult, preferenceResult, tokenResult] = await Promise.all([
    admin.from('warranties').select('id,expiry_date,status').eq('id', row.warranty_id).eq('user_id', row.user_id).maybeSingle(),
    admin.from('notification_preferences').select('enabled,warranty_reminders_enabled,reminder_days,expired_follow_up_days,notification_channels').eq('user_id', row.user_id).maybeSingle(),
    admin.from('device_tokens').select('id,device_token,platform').eq('user_id', row.user_id),
  ]);
  if (warrantyResult.error || preferenceResult.error || tokenResult.error) return { ok: false };
  const warranty = warrantyResult.data as { expiry_date: string | null; status: string } | null;
  const preference = preferenceResult.data as ReminderPreference | null;
  const deliverable = canDeliverReminder({
    warrantyExists: Boolean(warranty), currentExpiry: warranty?.expiry_date ?? null, scheduledExpiry: row.warranty_expiry_date,
    reminderKey: row.reminder_key, status: warranty?.status ?? 'deleted', preferences: preference,
  });
  // A channel is used only if the reminder was created for it and the user still allows it now.
  const allowed = new Set(preference?.notification_channels ?? []);
  const channels = (row.channels ?? []).filter((channel) => allowed.has(channel));
  return { ok: true, deliverable, channels, tokens: (tokenResult.data ?? []) as DeviceToken[] };
}

async function deliverDueReminders(admin: Admin, sender: PushSender, stats: Stats, deadline: number): Promise<void> {
  const seen = new Set<string>();
  while (Date.now() < deadline) {
    const now = new Date().toISOString();
    const { data, error } = await admin.from('notification_logs').select(LOG_COLUMNS)
      .in('status', ['scheduled', 'failed']).lte('scheduled_at', now).or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`)
      .lt('attempts', MAX_DELIVERY_ATTEMPTS).order('scheduled_at').limit(DELIVERY_BATCH_SIZE);
    if (error) throw new Error(`due query failed: ${error.message}`);
    const batch = ((data ?? []) as LogRow[]).filter((row) => !seen.has(row.id));
    if (!batch.length) return;
    for (const row of batch) {
      if (Date.now() >= deadline) { stats.budgetExhausted = true; return; }
      seen.add(row.id);
      await deliverReminder(admin, sender, stats, row);
    }
    if ((data ?? []).length < DELIVERY_BATCH_SIZE) return;
  }
  stats.budgetExhausted = true;
}

async function deliverReminder(admin: Admin, sender: PushSender, stats: Stats, row: LogRow): Promise<void> {
  const attempts = row.attempts + 1;
  // Conditional claim: only one run can move this row out of its current state.
  const { data: claimed, error: claimError } = await admin.from('notification_logs')
    .update({ status: 'processing', attempts, processing_started_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', row.status).eq('attempts', row.attempts).select('id').maybeSingle();
  if (claimError || !claimed) return;

  const context = await loadDeliveryContext(admin, row);
  if (!context.ok) {
    await finish(admin, row.id, { status: 'failed', processing_started_at: null, next_attempt_at: nextDeliveryRetryAt(attempts), last_error: 'Could not validate reminder ownership or preferences.' });
    stats.failed += 1;
    return;
  }
  if (!context.deliverable) {
    await finish(admin, row.id, { status: 'cancelled', processing_started_at: null, next_attempt_at: null });
    stats.cancelled += 1;
    return;
  }

  const results = await sendToDevices(admin, sender, stats, row, context.channels, context.tokens, null);
  const summary = summarizeDelivery({ channels: context.channels, results, previouslyDelivered: row.delivered_device_ids ?? [], pushAttempt: 1 });
  stats.devicesDelivered += results.filter((item) => item.outcome === 'delivered').length;

  if (summary.status === 'failed') {
    // Nothing reached the user (no in-app channel and no device accepted it): retry the whole row.
    await finish(admin, row.id, { status: 'failed', processing_started_at: null, next_attempt_at: nextDeliveryRetryAt(attempts), last_error: summary.lastError ?? 'No delivery channel is available.' });
    stats.failed += 1;
    return;
  }
  stats.devicesRetrying += summary.retryDeviceIds.length;
  await finish(admin, row.id, {
    status: 'sent', sent_at: new Date().toISOString(), processing_started_at: null, next_attempt_at: null,
    last_error: summary.lastError,
    delivered_device_ids: summary.deliveredDeviceIds, push_retry_device_ids: summary.retryDeviceIds,
    push_attempts: 1, push_retry_at: summary.pushRetryAt,
    provider_receipts: summary.receipts,
    receipt_check_at: summary.receipts.length ? new Date(Date.now() + RECEIPT_DELAY_MS).toISOString() : null,
  });
  stats.delivered += 1;
}

/** Retries push for devices that failed temporarily on an already-sent reminder. */
async function retryFailedPushes(admin: Admin, sender: PushSender, stats: Stats, deadline: number): Promise<void> {
  const seen = new Set<string>();
  while (Date.now() < deadline) {
    const now = new Date().toISOString();
    const { data, error } = await admin.from('notification_logs').select(LOG_COLUMNS)
      .eq('status', 'sent').not('push_retry_at', 'is', null).lte('push_retry_at', now).lt('push_attempts', MAX_PUSH_ATTEMPTS)
      .order('push_retry_at').limit(DELIVERY_BATCH_SIZE);
    if (error) throw new Error(`push retry query failed: ${error.message}`);
    const batch = ((data ?? []) as LogRow[]).filter((row) => !seen.has(row.id));
    if (!batch.length) return;
    for (const row of batch) {
      if (Date.now() >= deadline) { stats.budgetExhausted = true; return; }
      seen.add(row.id);
      await retryPush(admin, sender, stats, row);
    }
    if ((data ?? []).length < DELIVERY_BATCH_SIZE) return;
  }
  stats.budgetExhausted = true;
}

async function retryPush(admin: Admin, sender: PushSender, stats: Stats, row: LogRow): Promise<void> {
  const pushAttempt = row.push_attempts + 1;
  // Claim with a lease: if this run stops before finishing, the retry becomes due again after the lease.
  const lease = new Date(Date.now() + STALE_PROCESSING_MINUTES * 60_000).toISOString();
  const { data: claimed, error: claimError } = await admin.from('notification_logs')
    .update({ push_attempts: pushAttempt, push_retry_at: lease })
    .eq('id', row.id).eq('status', 'sent').eq('push_attempts', row.push_attempts).select('id').maybeSingle();
  if (claimError || !claimed) return;

  const context = await loadDeliveryContext(admin, row);
  if (!context.ok) return; // The lease makes it due again later.
  if (!context.deliverable) {
    await finish(admin, row.id, { push_retry_device_ids: [], push_retry_at: null });
    stats.pushRetryCancelled += 1;
    return;
  }

  const results = await sendToDevices(admin, sender, stats, row, context.channels, context.tokens, row.push_retry_device_ids ?? []);
  const summary = summarizeDelivery({ channels: context.channels, results, previouslyDelivered: row.delivered_device_ids ?? [], pushAttempt });
  stats.devicesDelivered += results.filter((item) => item.outcome === 'delivered').length;
  stats.devicesRetrying += summary.retryDeviceIds.length;
  const previousReceipts = Array.isArray(row.provider_receipts) ? row.provider_receipts as ReceiptLink[] : [];
  await finish(admin, row.id, {
    delivered_device_ids: summary.deliveredDeviceIds, push_retry_device_ids: summary.retryDeviceIds, push_retry_at: summary.pushRetryAt,
    last_error: summary.lastError,
    provider_receipts: [...previousReceipts, ...summary.receipts],
    receipt_check_at: summary.receipts.length ? new Date(Date.now() + RECEIPT_DELAY_MS).toISOString() : row.receipt_check_at,
    // New receipts get their own full set of checks; otherwise a row that already used its attempts
    // would drop the retry's receipts unchecked (and never clean up a DeviceNotRegistered token).
    ...(summary.receipts.length ? { receipt_check_attempts: 0 } : {}),
  });
  stats.pushRetried += 1;
}

async function finish(admin: Admin, id: string, values: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from('notification_logs').update(values).eq('id', id);
  if (error) logError('row_update_failed', error);
}

/**
 * Sends to the eligible devices and removes tokens the push service reports as dead. `retryOnly`
 * restricts a retry to devices that failed temporarily before.
 */
async function sendToDevices(admin: Admin, sender: PushSender, stats: Stats, row: LogRow, channels: string[], tokens: DeviceToken[], retryOnly: string[] | null): Promise<DeviceResult[]> {
  const targets = selectPushTargets({ channels, tokens, deliveredIds: row.delivered_device_ids ?? [], retryOnlyIds: retryOnly });
  const message = pushMessage(row);
  const results: DeviceResult[] = [];
  for (const token of targets.expo) {
    const result = isExpoPushToken(token.device_token)
      ? await sender.expo(token.device_token, message)
      : { outcome: 'invalid_token' as const, error: 'Stored native push token is malformed.' };
    results.push({ deviceId: token.id, ...result });
  }
  for (const token of targets.web) {
    const subscription = parseWebPushSubscription(token.device_token);
    const result = subscription ? await sender.web(subscription, message) : { outcome: 'invalid_token' as const, error: 'Stored Web Push subscription is invalid.' };
    results.push({ deviceId: token.id, ...result });
  }
  for (const result of results.filter((item) => item.outcome === 'invalid_token')) {
    const { error } = await admin.from('device_tokens').delete().eq('id', result.deviceId).eq('user_id', row.user_id);
    if (error) logError('token_cleanup_failed', error);
    else stats.invalidTokensRemoved += 1;
  }
  return results;
}

// ---------------------------------------------------------------------------------------------
// Push providers
// ---------------------------------------------------------------------------------------------

class PushSender {
  private webServer: Promise<webpush.ApplicationServer | null> | null = null;
  constructor(private readonly config: NotificationServerConfig) {}

  async expo(token: string, message: PushMessage): Promise<Omit<DeviceResult, 'deviceId'>> {
    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST', headers: expoHeaders(this.config), signal: AbortSignal.timeout(10_000),
        body: JSON.stringify(expoPushRequest(token, message)),
      });
      const payload = await response.json().catch(() => null);
      return classifyExpoSend(response.status, payload);
    } catch {
      return { outcome: 'retryable', error: 'Expo push request failed.' };
    }
  }

  async web(subscription: WebPushSubscription, message: PushMessage): Promise<Omit<DeviceResult, 'deviceId'>> {
    const server = await this.applicationServer();
    if (!server) return { outcome: 'permanent', error: 'Web Push server configuration is missing or invalid.' };
    try {
      await server.subscribe(subscription).pushTextMessage(JSON.stringify(message), { ttl: PUSH_TTL_SECONDS, urgency: webpush.Urgency.Normal, topic: message.tag.slice(0, 32) });
      return { outcome: 'delivered', error: null };
    } catch (error) {
      const gone = typeof error === 'object' && error !== null && 'isGone' in error && typeof error.isGone === 'function' && error.isGone();
      const status = typeof error === 'object' && error !== null && 'response' in error && error.response instanceof Response ? error.response.status : null;
      return classifyWebPushFailure(status, Boolean(gone));
    }
  }

  /** VAPID keys are imported once per run. */
  private applicationServer(): Promise<webpush.ApplicationServer | null> {
    this.webServer ??= (async () => {
      const { webPushVapidKeysJson: keys, webPushVapidSubject: subject } = this.config;
      if (!keys || !subject) return null;
      try {
        const vapidKeys = await webpush.importVapidKeys(JSON.parse(keys));
        return await webpush.ApplicationServer.new({ contactInformation: subject, vapidKeys });
      } catch (error) {
        logError('web_push_config_invalid', error);
        return null;
      }
    })();
    return this.webServer;
  }
}

function expoHeaders(config: NotificationServerConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (config.expoAccessToken) headers.Authorization = `Bearer ${config.expoAccessToken}`;
  return headers;
}

/** Expo receipts confirm hand-off to FCM/APNs; DeviceNotRegistered receipts remove the dead token. */
async function checkExpoReceipts(admin: Admin, config: NotificationServerConfig, stats: Stats): Promise<number> {
  const now = new Date().toISOString();
  const { data: pending, error } = await admin.from('notification_logs')
    .select('id,user_id,provider_receipts,provider_receipt_results,receipt_check_attempts').eq('status', 'sent').neq('provider_receipts', '[]')
    .or(`receipt_check_at.is.null,receipt_check_at.lte.${now}`).order('receipt_check_at').limit(DELIVERY_BATCH_SIZE);
  if (error) throw new Error(`receipt query failed: ${error.message}`);
  let checked = 0;
  for (const row of pending ?? []) {
    const receipts = Array.isArray(row.provider_receipts) ? row.provider_receipts as ReceiptLink[] : [];
    if (!receipts.length) continue;
    const attempts = row.receipt_check_attempts + 1;
    stats.receiptCheckAttempts += 1;
    try {
      const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
        method: 'POST', headers: expoHeaders(config), signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ ids: receipts.map((item) => item.receiptId) }),
      });
      if (!response.ok) throw new Error(`Expo receipts returned HTTP ${response.status}`);
      const payload = await response.json();
      const results = payload?.data as Record<string, { status?: string; details?: { error?: string } }> | undefined;
      const unresolved: ReceiptLink[] = [];
      const recorded: Array<{ receiptId: string; status: string; error: string | null; checkedAt: string }> = [];
      for (const receipt of receipts) {
        const result = results?.[receipt.receiptId];
        const outcome = classifyExpoReceipt(result);
        if (outcome === 'pending') { unresolved.push(receipt); continue; }
        recorded.push({ receiptId: receipt.receiptId, status: result?.status ?? 'unknown', error: result?.details?.error ?? null, checkedAt: new Date().toISOString() });
        if (outcome === 'invalid_token') {
          const { error: deleteError } = await admin.from('device_tokens').delete().eq('id', receipt.deviceTokenId).eq('user_id', row.user_id);
          if (!deleteError) stats.invalidTokensRemoved += 1;
        }
      }
      const keepPending = unresolved.length > 0 && attempts < 3;
      const previousResults = Array.isArray(row.provider_receipt_results) ? row.provider_receipt_results : [];
      const { error: updateError } = await admin.from('notification_logs').update({
        provider_receipts: keepPending ? unresolved : [], provider_receipt_results: [...previousResults, ...recorded].slice(-100),
        receipt_check_attempts: attempts, receipt_check_at: keepPending ? new Date(Date.now() + RECEIPT_DELAY_MS).toISOString() : null,
      }).eq('id', row.id).eq('user_id', row.user_id);
      if (updateError) throw new Error(`Receipt results could not be saved: ${updateError.message}`);
      checked += 1;
    } catch (receiptError) {
      stats.receiptCheckFailures += 1;
      logError('receipt_check_failed', receiptError);
      const keepPending = attempts < 3;
      const { error: retryUpdateError } = await admin.from('notification_logs').update({
        provider_receipts: keepPending ? receipts : [], receipt_check_attempts: attempts,
        receipt_check_at: keepPending ? new Date(Date.now() + RECEIPT_DELAY_MS).toISOString() : null,
      }).eq('id', row.id).eq('user_id', row.user_id);
      if (retryUpdateError) logError('receipt_retry_schedule_failed', retryUpdateError);
    }
  }
  return checked;
}
