# Warranty reminder delivery

This scheduled function scans the existing `warranties` and `notification_preferences` tables, inserts date-keyed `notification_logs` idempotently, re-checks current warranty ownership/expiry and the exact reminder preference before delivery, and retries temporary delivery failures with bounded backoff. Deleted warranties cascade-delete their logs; changed expiry dates and reminder schedules that the user disabled are cancelled. Expo receipts are checked after acceptance, receipt outcomes are retained, and invalid device tokens are removed. This function is not deployed by this change.

## Providers

- Android/iOS: Expo Push Service (`expo-notifications` client tokens; native push requires a development/production build and FCM/APNs credentials).
- Web: browser Push API + service worker and VAPID Web Push. Expo explicitly does not provide Web Push. The server uses `@negrel/webpush` because it is Deno/WebCrypto compatible. Its maintainers note that its cryptography has not received expert review; arrange an independent review or use a managed Web Push provider before enabling this path for sensitive/high-volume production use.

### Web Push migration path

Keep browser permission and service-worker click handling. Replace only the server-side `sendWeb()` provider adapter after selecting a provider with an independently reviewed cryptographic implementation or a managed delivery service. If it accepts standard browser `PushSubscription` plus VAPID, existing subscriptions and `device_tokens` can remain. If it requires provider-issued endpoints or credentials, add an additive migration and authenticated registration RPC, ask browsers to resubscribe, and keep provider credentials in Edge Function Secrets. Do not send subscription keys or private credentials to the client beyond the browser's standard subscription object.
- In-app history: the same user-owned `notification_logs` rows. Clients can select their own logs and update only `read_at`; only the server function creates/delivers logs.

## Manual setup (not performed)

1. Review and manually apply `supabase/migrations/20261212000600_add_notification_delivery.sql`, then `20261212000700_lock_notification_client_access.sql`.
2. Add Edge Function secrets: `WARRANTY_REMINDER_CRON_SECRET` (random high-entropy value), `WEB_PUSH_VAPID_KEYS_JSON` (private/public VAPID JWK JSON), and `WEB_PUSH_VAPID_SUBJECT` (`mailto:...`). Add `EXPO_ACCESS_TOKEN` if Expo Enhanced Push Security is enabled. Supabase injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; the latter is consumed only by the server function. Never put these secrets into Expo variables.
3. Put only the matching VAPID public key in `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` for browser builds.
4. Set the native `extra.eas.projectId`, create Android FCM v1 and iOS APNs credentials through EAS, then build a development client. The current project has no EAS project ID, so native token registration reports that setup is required.
5. Review and run `supabase/schedules/warranty-reminders.sql` only after entering the project URL, publishable key, and the same cron secret into Supabase Vault. Do not store a service-role key in Vault for this cron call.
6. Deploy `process-warranty-reminders` manually after reviewing the function and secrets. `verify_jwt` is disabled only for this function because the scheduled request is protected by the separate `x-cron-secret`; all normal user-facing data access continues through authenticated RLS.
7. Host Web output over HTTPS and ensure `/lifeledger-push-sw.js` is served from the origin root. Browser permission prompts occur only when the user presses “Enable on this browser.”

No real provider request, migration, schedule, deployment, build, or device delivery test was run as part of this implementation.
