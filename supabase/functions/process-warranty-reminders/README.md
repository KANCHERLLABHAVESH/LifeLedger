# Warranty reminder delivery

Scheduled every 15 minutes by pg_cron (`supabase/schedules/warranty-reminders.sql`). Each run:

1. **Authorizes** the request: `WARRANTY_REMINDER_CRON_SECRET` must be set and at least 32 characters, and the `x-cron-secret` header must match it (constant-time). Only then is the service-role client created. Wrong or missing header: 401. Misconfiguration: 500 with names only.
2. **Checks Expo receipts** from earlier sends and deletes tokens Expo reports as `DeviceNotRegistered`.
3. **Schedules** reminders for users whose reminder window is open (09:00 or later on their own calendar day, from their saved IANA time zone). Milestones come from `reminder_days` (default 30, 15, 7, 1, 0) plus the optional `expired_follow_up_days`. The warranty scan range follows the longest configured milestone (up to 365 days either side). Rows are inserted with `ignoreDuplicates` on the unique `(warranty_id, reminder_key, warranty_expiry_date)` index, so re-runs never duplicate a reminder.
4. **Delivers** due rows in batches of 100 within a 90-second budget. Each row is claimed with a conditional update (status and attempt count must still match), then ownership, the current expiry date, the warranty status and the user's current preferences are re-read; anything no longer deliverable is cancelled. In-app history counts as delivered; each device's push result is recorded separately.
5. **Retries push per device**: temporary failures (HTTP 429/5xx, network errors, Expo `MessageRateExceeded`) are retried after 10, 30 and 90 minutes for those devices only. Devices that already received the reminder are never sent it again. Dead tokens (`DeviceNotRegistered`, Web Push 404/410, malformed tokens) are deleted. Permanent errors are recorded and not retried. If nothing reached the user, the whole row is retried after 5, 10, 20 and 40 minutes (5 attempts).

Logs are single-line JSON with counts and redacted error text only (no tokens, subscriptions, product names or secrets). Push payloads carry a generic body; the product name stays in the user's private in-app history. Push TTL is 24 hours.

Requires migration `20261213000100_add_push_delivery_tracking.sql`. **Deploy this version only after that migration is applied**, or every delivery update will fail on the missing columns.

## Providers

- Android/iOS: Expo Push Service (`expo-notifications` client tokens; native push requires a development/production build and FCM/APNs credentials).
- Web: browser Push API + service worker and VAPID Web Push. Expo explicitly does not provide Web Push. The server uses `@negrel/webpush` because it is Deno/WebCrypto compatible. Its maintainers note that its cryptography has not received expert review; arrange an independent review or use a managed Web Push provider before enabling this path for sensitive/high-volume production use.

### Web Push migration path

Keep browser permission and service-worker click handling. Replace only the server-side `sendWeb()` provider adapter after selecting a provider with an independently reviewed cryptographic implementation or a managed delivery service. If it accepts standard browser `PushSubscription` plus VAPID, existing subscriptions and `device_tokens` can remain. If it requires provider-issued endpoints or credentials, add an additive migration and authenticated registration RPC, ask browsers to resubscribe, and keep provider credentials in Edge Function Secrets. Do not send subscription keys or private credentials to the client beyond the browser's standard subscription object.
- In-app history: the same user-owned `notification_logs` rows. Clients can select their own logs and update only `read_at`; only the server function creates/delivers logs.

## Manual setup (not performed)

1. Follow `docs/production-runbook.md` steps 4-5: the migrations through `20261213000100_add_push_delivery_tracking.sql` must be applied. Do not re-run `20261212000100_initial_schema.sql`. Do not assume the listed files are pending; confirm each migration's status before applying.
2. Add Edge Function secrets: `WARRANTY_REMINDER_CRON_SECRET` (random, at least 32 characters), `WEB_PUSH_VAPID_KEYS_JSON` (private/public VAPID JWK JSON), and `WEB_PUSH_VAPID_SUBJECT` (`mailto:...`). Add `EXPO_ACCESS_TOKEN` if Expo Enhanced Push Security is enabled. Supabase injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; the latter is consumed only by the server function. Never put these secrets into Expo variables.
3. Put only the matching VAPID public key in `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` for browser builds.
4. Set the native `extra.eas.projectId`, create Android FCM v1 and iOS APNs credentials through EAS, then build a development client. The current project has no EAS project ID, so native token registration reports that setup is required.
5. Review `supabase/schedules/warranty-reminders.sql` and run it one section at a time: Vault secrets (project URL, publishable key, the same cron secret), check, schedule, verify; pause/resume/remove sections are included. Do not store a service-role key in Vault for this cron call.
6. Deploy `process-warranty-reminders` manually after reviewing the function and secrets. `verify_jwt` is disabled only for this function because the scheduled request is protected by the separate `x-cron-secret`; all normal user-facing data access continues through authenticated RLS.
7. Host Web output over HTTPS and ensure `/lifeledger-push-sw.js` is served from the origin root. Browser permission prompts occur only when the user presses “Enable on this browser.”

No real provider request, migration, schedule, deployment, build, or device delivery test was run as part of this implementation.
