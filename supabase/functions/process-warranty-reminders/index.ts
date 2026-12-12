import { createClient } from 'npm:@supabase/supabase-js@2';
import * as webpush from 'jsr:@negrel/webpush@0.5.0';
import { buildReminderCandidates, canDeliverReminder, nextRetryAt, type ReminderPreference } from '../../../lib/notifications/scheduler.ts';
import { loadNotificationServerConfig, type NotificationServerConfig } from '../_shared/notification-config.ts';

type WarrantyRow = { id: string; user_id: string; expiry_date: string | null; status: string; product: { product_name: string } | null };
type Preferences = ReminderPreference & { user_id: string };
type Subscription = { endpoint: string; keys: { auth: string; p256dh: string } };
type ExpoReceiptLink = { receiptId: string; deviceTokenId: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const serverConfig = loadNotificationServerConfig();
  if (!serverConfig.config) return json({ error: `Server configuration is missing: ${serverConfig.missing.join(', ')}.` }, 500);
  const config = serverConfig.config;
  if (!constantTimeEquals(request.headers.get('x-cron-secret') ?? '', config.cronSecret)) return json({ error: 'Unauthorized.' }, 401);

  const admin = createClient(config.supabaseUrl, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  try {
    const [warranties, preferenceRows] = await Promise.all([loadReminderWarranties(admin), loadAllPreferences(admin)]);
    await checkExpoReceipts(admin, config, now);
    const preferences = new Map(preferenceRows.map((item) => [item.user_id, item as Preferences]));
    const insertRows = warranties.flatMap((raw) => {
      const warranty = raw as unknown as WarrantyRow;
      if (!warranty.expiry_date) return [];
      const preference = preferences.get(warranty.user_id);
      if (!preference) return [];
      return buildReminderCandidates(warranty.id, warranty.expiry_date, today, preference).map((candidate) => ({
        user_id: warranty.user_id,
        warranty_id: warranty.id,
        reminder_type: candidate.daysBefore < 0 ? 'expired_notice' : 'expiry_reminder',
        reminder_key: candidate.key,
        warranty_expiry_date: candidate.expiryDate,
        scheduled_at: now,
        status: 'scheduled',
        title: candidate.daysBefore < 0 ? 'Warranty follow-up' : candidate.daysBefore === 0 ? 'Warranty expires today' : 'Warranty expiry coming up',
        body: candidate.daysBefore < 0
          ? `${warranty.product?.product_name ?? 'A product'} warranty expired ${Math.abs(candidate.daysBefore)} days ago.`
          : candidate.daysBefore === 0
            ? `${warranty.product?.product_name ?? 'A product'} warranty expires today.`
            : `${warranty.product?.product_name ?? 'A product'} warranty expires in ${candidate.daysBefore} days.`,
        channels: preference.notification_channels,
      }));
    });

    let scheduled = 0;
    if (insertRows.length) {
      const { data, error } = await admin.from('notification_logs').upsert(insertRows, { onConflict: 'warranty_id,reminder_key,warranty_expiry_date', ignoreDuplicates: true }).select('id');
      if (error) throw new Error(error.message);
      scheduled = data?.length ?? 0;
    }

    const { error: staleError } = await admin.from('notification_logs').update({ status: 'failed', processing_started_at: null, next_attempt_at: now, last_error: 'A previous delivery attempt did not finish.' })
      .eq('status', 'processing').lt('processing_started_at', new Date(Date.now() - 10 * 60_000).toISOString());
    if (staleError) throw new Error(staleError.message);

    const { data: due, error: dueError } = await admin.from('notification_logs').select('id,user_id,warranty_id,reminder_type,reminder_key,warranty_expiry_date,title,body,channels,status,attempts').in('status', ['scheduled', 'failed']).lte('scheduled_at', now).or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`).lt('attempts', 5).order('scheduled_at').limit(100);
    if (dueError) throw new Error(dueError.message);

    let delivered = 0;
    let cancelled = 0;
    let failed = 0;
    for (const log of due ?? []) {
      const { data: claimed, error: claimError } = await admin.from('notification_logs').update({ status: 'processing', attempts: log.attempts + 1, processing_started_at: new Date().toISOString() }).eq('id', log.id).eq('status', log.status).select('id').maybeSingle();
      if (claimError || !claimed) continue;

      const [warrantyResult, preferenceResult, tokenResult] = await Promise.all([
        admin.from('warranties').select('id,user_id,expiry_date,status,product:products(product_name)').eq('id', log.warranty_id).eq('user_id', log.user_id).maybeSingle(),
        admin.from('notification_preferences').select('enabled,warranty_reminders_enabled,reminder_days,expired_follow_up_days,notification_channels').eq('user_id', log.user_id).maybeSingle(),
        admin.from('device_tokens').select('id,device_token,platform').eq('user_id', log.user_id),
      ]);
      if (warrantyResult.error || preferenceResult.error || tokenResult.error) {
        const attempts = log.attempts + 1;
        await admin.from('notification_logs').update({ status: 'failed', processing_started_at: null, next_attempt_at: nextRetryAt(attempts), last_error: 'Could not validate reminder ownership or preferences.' }).eq('id', log.id);
        failed += 1;
        continue;
      }
      const warranty = warrantyResult.data;
      const prefs = preferenceResult.data;
      const tokens = tokenResult.data;
      const preference = prefs as ReminderPreference | null;
      if (!warranty || !canDeliverReminder({ warrantyExists: Boolean(warranty), currentExpiry: warranty?.expiry_date ?? null, scheduledExpiry: log.warranty_expiry_date, reminderKey: log.reminder_key, status: warranty?.status ?? 'deleted', preferences: preference })) {
        await admin.from('notification_logs').update({ status: 'cancelled', processing_started_at: null, next_attempt_at: null }).eq('id', log.id);
        cancelled += 1;
        continue;
      }
      const allowedChannels = new Set(preference?.notification_channels ?? []);
      const logChannels = (log.channels ?? []).filter((channel: string) => allowedChannels.has(channel));
      // Push payloads pass through Expo, Apple, Google and browser push services, so they carry only a
      // generic message. The detailed text (product name) stays in the in-app history row.
      // Web URLs must not contain the "(app)" route group: Expo Router omits groups from browser paths.
      const message = { title: log.title ?? 'Warranty reminder', body: 'Open LifeLedger to see which warranty needs attention.', url: `/warranty/${log.warranty_id}`, tag: `lifeledger-${log.id}`, data: { notificationId: log.id, warrantyId: log.warranty_id } };
      const deliveryErrors: string[] = [];
      let deliveredToDevices = 0;
      const expoReceipts: ExpoReceiptLink[] = [];
      const activeTokens = tokens ?? [];

      if (logChannels.includes('native_push')) {
        for (const token of activeTokens.filter((item) => item.platform === 'ios' || item.platform === 'android')) {
          const result = await sendExpo(config, token.device_token, message);
          if (result.invalid) await admin.from('device_tokens').delete().eq('id', token.id).eq('user_id', log.user_id);
          if (result.error && !result.invalid) deliveryErrors.push(result.error);
          if (!result.error) deliveredToDevices += 1;
          if (result.receiptId) expoReceipts.push({ receiptId: result.receiptId, deviceTokenId: token.id });
        }
      }
      if (logChannels.includes('web_push')) {
        for (const token of activeTokens.filter((item) => item.platform === 'web')) {
          let subscription: Subscription | null = null;
          try { if (token.device_token.length <= 8192) subscription = JSON.parse(token.device_token) as Subscription; } catch { subscription = null; }
          if (!subscription?.endpoint || !subscription.keys?.auth || !subscription.keys?.p256dh) {
            await admin.from('device_tokens').delete().eq('id', token.id).eq('user_id', log.user_id);
            continue;
          }
          const result = await sendWeb(config, subscription, message);
          if (result.invalid) await admin.from('device_tokens').delete().eq('id', token.id).eq('user_id', log.user_id);
          if (result.error && !result.invalid) deliveryErrors.push(result.error);
          if (!result.error) deliveredToDevices += 1;
        }
      }

      // Retry only when nothing reached the user. If any device (or the in-app channel) received the
      // reminder, a retry would re-send it to every device, so record the partial failure and stop.
      const reachedUser = deliveredToDevices > 0 || logChannels.includes('in_app');
      if (deliveryErrors.length && !reachedUser) {
        const attempts = log.attempts + 1;
        await admin.from('notification_logs').update({ status: 'failed', processing_started_at: null, next_attempt_at: nextRetryAt(attempts), last_error: deliveryErrors.join('; ').slice(0, 1000) }).eq('id', log.id);
        failed += 1;
      } else {
        await admin.from('notification_logs').update({ status: 'sent', sent_at: new Date().toISOString(), processing_started_at: null, next_attempt_at: null, last_error: deliveryErrors.length ? `Partial delivery: ${deliveryErrors.join('; ')}`.slice(0, 1000) : null, provider_receipts: expoReceipts, receipt_check_at: expoReceipts.length ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).eq('id', log.id);
        delivered += 1;
      }
    }
    return json({ scheduled, delivered, cancelled, failed });
  } catch {
    return json({ error: 'Reminder processing failed. Check the Edge Function server logs.' }, 500);
  }
});

async function loadReminderWarranties(admin: ReturnType<typeof createClient>): Promise<WarrantyRow[]> {
  const rows: WarrantyRow[] = [];
  const startDate = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + 31 * 86_400_000).toISOString().slice(0, 10);
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from('warranties').select('id,user_id,expiry_date,status,product:products(product_name)')
      .not('expiry_date', 'is', null).neq('status', 'cancelled').gte('expiry_date', startDate).lte('expiry_date', endDate)
      .order('expiry_date').range(offset, offset + 999);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as WarrantyRow[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function loadAllPreferences(admin: ReturnType<typeof createClient>): Promise<Preferences[]> {
  const rows: Preferences[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from('notification_preferences')
      .select('user_id,enabled,warranty_reminders_enabled,reminder_days,expired_follow_up_days,notification_channels')
      .order('user_id').range(offset, offset + 999);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as Preferences[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function sendExpo(config: NotificationServerConfig, token: string, message: { title: string; body: string; tag: string; data: Record<string, string> }): Promise<{ error: string | null; invalid?: boolean; receiptId?: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (config.expoAccessToken) headers.Authorization = `Bearer ${config.expoAccessToken}`;
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST', headers, signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ to: token, title: message.title, body: message.body, data: { ...message.data, url: message.url }, channelId: 'default', collapseId: message.tag, priority: 'high' }),
    });
    const payload = await response.json();
    const rawTicket = payload?.data;
    const ticket = Array.isArray(rawTicket) ? rawTicket[0] : rawTicket;
    if (!ticket || typeof ticket.status !== 'string') return { error: 'Expo did not return a push ticket.' };
    if (!response.ok) return { error: `Expo push returned HTTP ${response.status}.` };
    if (ticket?.status === 'error') return { error: ticket.details?.error === 'DeviceNotRegistered' ? 'Expo device token is no longer registered.' : 'Expo push delivery failed.', invalid: ticket.details?.error === 'DeviceNotRegistered' };
    return { error: null, receiptId: typeof ticket.id === 'string' ? ticket.id : undefined };
  } catch { return { error: 'Expo push request failed.' }; }
}

async function checkExpoReceipts(admin: ReturnType<typeof createClient>, config: NotificationServerConfig, now: string): Promise<void> {
  const { data: pending, error } = await admin.from('notification_logs')
    .select('id,user_id,provider_receipts,receipt_check_attempts').eq('status', 'sent').neq('provider_receipts', '[]')
    .or(`receipt_check_at.is.null,receipt_check_at.lte.${now}`).order('receipt_check_at').limit(100);
  if (error) throw new Error(error.message);
  for (const log of pending ?? []) {
    const receipts = Array.isArray(log.provider_receipts) ? log.provider_receipts as ExpoReceiptLink[] : [];
    if (!receipts.length) continue;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (config.expoAccessToken) headers.Authorization = `Bearer ${config.expoAccessToken}`;
      const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
        method: 'POST', headers, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ ids: receipts.map((item) => item.receiptId) }),
      });
      if (!response.ok) throw new Error('receipt request failed');
      const payload = await response.json();
      const results = payload?.data as Record<string, { status?: string; details?: { error?: string } }> | undefined;
      const unresolved: ExpoReceiptLink[] = [];
      const recorded: Array<{ receiptId: string; status: string; error: string | null; checkedAt: string }> = [];
      for (const receipt of receipts) {
        const result = results?.[receipt.receiptId];
        if (!result) { unresolved.push(receipt); continue; }
        recorded.push({ receiptId: receipt.receiptId, status: result.status ?? 'unknown', error: result.details?.error ?? null, checkedAt: new Date().toISOString() });
        if (result.status === 'error' && result.details?.error === 'DeviceNotRegistered') {
          await admin.from('device_tokens').delete().eq('id', receipt.deviceTokenId).eq('user_id', log.user_id);
        }
      }
      const attempts = log.receipt_check_attempts + 1;
      const keepPending = unresolved.length > 0 && attempts < 3;
      const previousResults = Array.isArray(log.provider_receipt_results) ? log.provider_receipt_results : [];
      await admin.from('notification_logs').update({ provider_receipts: keepPending ? unresolved : [], provider_receipt_results: [...previousResults, ...recorded].slice(-100), receipt_check_attempts: attempts, receipt_check_at: keepPending ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).eq('id', log.id).eq('user_id', log.user_id);
    } catch {
      const attempts = log.receipt_check_attempts + 1;
      const keepPending = attempts < 3;
      await admin.from('notification_logs').update({ provider_receipts: keepPending ? receipts : [], receipt_check_attempts: attempts, receipt_check_at: keepPending ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).eq('id', log.id).eq('user_id', log.user_id);
    }
  }
}

async function sendWeb(config: NotificationServerConfig, subscription: Subscription, message: { title: string; body: string; tag: string; url: string }): Promise<{ error: string | null; invalid?: boolean }> {
  try {
    if (!isAllowedPushEndpoint(subscription.endpoint)) return { error: 'Web Push endpoint is not an allowed browser push service.', invalid: true };
    const serializedKeys = config.webPushVapidKeysJson;
    const subject = config.webPushVapidSubject;
    if (!serializedKeys || !subject) return { error: 'Web Push server configuration is missing.' };
    const vapidKeys = await webpush.importVapidKeys(JSON.parse(serializedKeys));
    const appServer = await webpush.ApplicationServer.new({ contactInformation: subject, vapidKeys });
    await appServer.subscribe(subscription).pushTextMessage(JSON.stringify(message), { ttl: 3600, urgency: webpush.Urgency.Normal, topic: message.tag.slice(0, 32) });
    return { error: null };
  } catch (error) {
    const gone = typeof error === 'object' && error !== null && 'isGone' in error && typeof error.isGone === 'function' && error.isGone();
    const responseStatus = typeof error === 'object' && error !== null && 'response' in error && error.response instanceof Response ? error.response.status : null;
    return { error: responseStatus ? `Web Push returned HTTP ${responseStatus}.` : 'Web Push delivery failed.', invalid: gone };
  }
}

function isAllowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return host === 'fcm.googleapis.com' || host === 'web.push.apple.com' ||
      host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') ||
      /^wns[0-9a-z-]*\.notify\.windows\.com$/.test(host);
  } catch { return false; }
}

function constantTimeEquals(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) difference |= leftBytes[index] ^ rightBytes[index];
  return difference === 0;
}
