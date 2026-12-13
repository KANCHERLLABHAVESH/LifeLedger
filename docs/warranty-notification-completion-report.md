# Warranty Notification System: Completion Report

Date: 2026-12-13 · Project ref: `yzgumypotgpvgfmhonsd` (Supabase Cloud)

**Status in one line.** The code is complete and verified locally (unit, static, type, lint and web-export checks). Nothing has been deployed, no SQL has been run, no Vault secret has been created, and **no real push notification has been sent or received**. Production needs the approval-gated steps in section 11.

---

## 1. What already existed (audit)

| Area | Found | Gap fixed in this change |
| --- | --- | --- |
| `process-warranty-reminders` | Cron-secret gate (constant time), idempotent insert, claim by conditional update, revalidation before sending, Expo + Web Push, receipt checks, invalid-token cleanup | Push failures were **never retried**: in-app is always a channel, so a row counted as "reached the user" and was closed. Scan window fixed at +31 days, although reminder days up to 365 are allowed. One batch of 100 per run. No logs (generic catch). Weak cron secrets accepted. Web Push TTL 1 h; Expo had no TTL or sound. `ExpoError` would have been retried |
| Tables and constraints | `notification_logs` with dedupe index `(warranty_id, reminder_key, warranty_expiry_date)`, status check, attempts and receipts; `device_tokens` writable only through RPCs; FK cascade on warranty delete | No per-device delivery tracking (added) |
| Preferences | `enabled`, `warranty_reminders_enabled`, `reminder_days` (0–365, default 30/15/7/1/0), `expired_follow_up_days`, channels, `timezone` | none |
| Time zone | `localClock`; reminders open at 09:00 local | none (more tests added) |
| Client | Permission flow, Expo token registration and refresh, Web Push subscription and refresh, list, unread count, mark read and mark all read, deep links (native listener + service worker) | No foreground handler, so native notifications were dropped while the app was open. Android channel created **after** the permission request (Android 13+ needs it before). Token format not validated |
| Cron SQL | Create-job statement only | No Vault, check, pause, resume or remove SQL; no pg_net timeout |

## 2. What changed

**Server (Edge Function, not deployed)**
- The cron secret must be at least 32 characters; otherwise 500 with the problem name only. The `x-cron-secret` check runs before the service-role client is created.
- The warranty scan range now follows the longest configured milestone (up to 365 days before or after, ±1 day of margin).
- Batches of 100 run repeatedly within a 90 s budget; the response reports `budgetExhausted`.
- **Per-device delivery.** Each device result is classified as `delivered`, `invalid_token`, `retryable` or `permanent`:
  - Devices that already received a reminder are never sent it again.
  - Temporary failures retry only on the failing devices, after 10, 30 and 90 minutes.
  - Dead or malformed tokens are deleted. Permanent errors are recorded and not retried.
  - Whole-row retry (5, 10, 20, 40 min; 5 attempts) applies only when nothing reached the user.
- Push-retry claims use a lease, so a crashed run cannot lose a retry and two runs cannot double-send.
- Payloads are generic (no product name), with a 24 h TTL. Expo sends sound, high priority, `channelId: default` and `collapseId`.
- Logs are one-line JSON with counts and redacted errors (tokens, URLs and long opaque strings are removed).

**Shared logic.** New file `lib/notifications/delivery.ts`. It is pure and has no I/O, so Jest and Deno share it.

**Database (file only, not applied).** New migration `20261213000100_add_push_delivery_tracking.sql`. It is additive only:
- four defaulted or nullable columns: `delivered_device_ids`, `push_retry_device_ids`, `push_attempts`, `push_retry_at`
- one check and one partial index
- no grants and no policies

**Client (redesigned UI untouched)**
- `configureForegroundNotifications()` is called once from the root layout. It shows a banner, adds the reminder to the list and plays a sound on Android and iOS. It does nothing on web.
- The Android `default` channel is created before the permission prompt and again on token refresh.
- If the user has permanently denied permission, the app doesn't ask again; it tells them to change it in settings.
- Expo tokens are validated before they are registered.

**Cron SQL.** `supabase/schedules/warranty-reminders.sql` was rewritten in sections (see section 7).

## 3. Files

| New | Modified |
| --- | --- |
| `lib/notifications/delivery.ts` | `supabase/functions/process-warranty-reminders/index.ts` (rewritten) |
| `lib/notifications/__tests__/delivery.test.ts` | `supabase/functions/process-warranty-reminders/README.md` |
| `supabase/migrations/20261213000100_add_push_delivery_tracking.sql` | `supabase/schedules/warranty-reminders.sql` |
| `docs/warranty-notification-completion-report.md` | `lib/notifications/registration.ts`, `src/app/_layout.tsx` |
| | `lib/supabase/database.types.ts`, `lib/supabase/__tests__/migrations.test.ts` |
| | `docs/production-runbook.md`, `docs/production-migration-readiness.md`, `docs/edge-function-secrets-inventory.md` |

Not touched: authentication, OCR functions, the storage bucket, environment files (`.env` is still the only one), and Git history.

## 4. Database dependencies

- Migrations `20261212000600`, `0700` and `0800` (notification delivery, client lock-down, time zone) **and the new `20261213000100`** must be applied before this function version is deployed. Otherwise every delivery update fails on the missing columns.
- **This changes approval A2.** The `db push --dry-run` must now list `20261212000300` … `20261212001000` **then `20261213000100`**, and nothing else. A1 (repair 0001/0002) is unchanged.
- Rollback for the new migration: drop the four columns and the index, after redeploying the previous function version.
- RLS stays on.
  - Clients can still read only their own `notification_logs` and update only `read_at`.
  - `device_tokens` are still writable only through `register_device_token` and `remove_device_token`.
  - The new columns are written only by the service role.

## 5. Edge Function readiness

| Check | State |
| --- | --- |
| Strict TypeScript compile (scratch config: Deno globals and webpush stubbed, real supabase-js types) | Passes. Deno is not installed here, so `deno check` was not run |
| `verify_jwt = false` in `supabase/config.jsonc`; gate is `x-cron-secret` | Unchanged, by design |
| Secret checked before any database access | Yes (static test) |
| Idempotent scheduling; conditional claims | Yes (static tests) |
| Deployed | **No** |

## 6. Secrets (names only)

| Where | Name | Required | Notes |
| --- | --- | --- | --- |
| Edge Function secret | `WARRANTY_REMINDER_CRON_SECRET` | Yes | At least 32 random characters. Same value as Vault `lifeledger_warranty_cron_secret` |
| Edge Function secret | `WEB_PUSH_VAPID_KEYS_JSON` | For Web Push | Private and public VAPID JWK JSON |
| Edge Function secret | `WEB_PUSH_VAPID_SUBJECT` | For Web Push | `mailto:` or `https:` contact |
| Edge Function secret | `EXPO_ACCESS_TOKEN` | Optional | Only if Expo Enhanced Push Security is on |
| Injected by Supabase | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Automatic | Server only; never in Vault or the client |
| Client (`.env`) | `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | For Web Push | Public key only |
| Build config (`.env`) | `EAS_PROJECT_ID` | For native push | Read by `app.config.ts` |
| Vault | `lifeledger_supabase_url`, `lifeledger_publishable_key`, `lifeledger_warranty_cron_secret` | Yes | Read by the cron job |

## 7. Vault and cron SQL

All of it is in `supabase/schedules/warranty-reminders.sql`, which contains no credentials. Run one section at a time. Sections 1, 5, 6 and 7 are commented out, so running the whole file by mistake cannot create placeholder secrets or pause or remove the job.

| Section | Purpose | Statement |
| --- | --- | --- |
| 0 | Extensions | `create extension if not exists pg_cron …; … pg_net …` |
| 1 | Create Vault secrets | `select vault.create_secret('<value>', 'lifeledger_…', '…');` ×3 (or use the Vault UI); rotate with `vault.update_secret` |
| 2 | Check secrets | Names, lengths and URL format only; never values |
| 3 | Create or update job | `cron.schedule('lifeledger-process-warranty-reminders', '*/15 * * * *', net.http_post(… Vault …, timeout_milliseconds := 120000))` |
| 4 | Check | `cron.job`, `cron.job_run_details`, `net._http_response` (200 = OK, 401 = secret mismatch, 500 = function secrets incomplete) |
| 5 / 6 | Pause / resume | `cron.alter_job(job_id := (select jobid …), active := false / true)` |
| 7 | Remove | `select cron.unschedule('lifeledger-process-warranty-reminders');` |
| 8 | One-off manual run | Same `net.http_post` as the job |

## 8. Security

- Cron authorization is server-side: a constant-time comparison, a minimum secret strength, and a check before the admin client is created. Auth is not disabled for any user-facing path.
- No service-role key in the client, Vault or SQL; tests check the SQL for hardcoded keys and project URLs.
- User IDs are never taken from the client.
  - The function re-reads each warranty with `id` **and** `user_id`.
  - Token deletes are scoped by `user_id`.
  - Client RPCs use `auth.uid()`.
- Input validation:
  - Expo token format, on the client and on the server.
  - Web Push endpoint allow-list (HTTPS, known push services, no port, no credentials; blocks SSRF) and a size cap.
  - Product names are cleaned of control characters and capped.
  - The service-worker deep link is path-only (`safePath`).
- Privacy: push payloads are generic, and logs contain no tokens, subscriptions, product names or secrets.
- Residual risk: `@negrel/webpush` cryptography has not had an independent review (noted in the function README).

## 9. Test results (run 2026-12-13 on this workstation)

| Command | Result |
| --- | --- |
| `npm test` | **32 suites, 407 tests passed** (30 new in `delivery.test.ts`; 2 new in `migrations.test.ts`) |
| `npm run typecheck` | Exit 0, no errors |
| `npm run lint` | Exit 0, no warnings or errors |
| `npm run export:web` | Exit 0; `dist/lifeledger-push-sw.js` present |
| Edge Function strict `tsc` (scratch config) | 0 errors |

What the new tests cover:
- scheduling and time zone (Asia/Kolkata against America/Los_Angeles for the same instant; window closed before 09:00)
- duplicate prevention (delivered devices excluded; retry limited to failed devices; `ignoreDuplicates`; conditional claims)
- retry and backoff limits
- invalid tokens (Expo `DeviceNotRegistered`, Web Push 404/410, malformed)
- preferences and channels
- authorization order
- log redaction
- cron SQL safety

**Not tested:** real Expo, FCM, APNs or Web Push delivery; running against a real database; `deno check`; the cron job itself. None of these have been run.

## 10. Manual device testing checklist (after deployment)

**Android (development or production build with an EAS project ID and FCM v1 credentials)**
1. Settings → Notifications → enable. The Android 13+ permission prompt appears, and the channel "Warranty reminders" exists in system settings.
2. Deny the prompt, then enable again. The app sends you to device settings and does not re-prompt.
3. Allow. A `device_tokens` row appears for your user only.
4. Create a warranty that expires tomorrow, with your time zone set and 1 in reminder days. After 09:00 local, within 15 minutes, a push arrives.
5. With the app in the foreground a banner shows; in the background a system notification shows. Tapping either opens that warranty, and the item is marked read.
6. The unread badge and the in-app list update; "mark all read" clears the badge.
7. Turn reminders off and repeat: nothing is sent, and the row is `cancelled` if it was already scheduled.
8. Delete the warranty: no push is sent.
9. Uninstall the app and trigger a send: the token is removed after the Expo receipt check.
10. Sign out: the device token is removed.

**Web (HTTPS or localhost; VAPID keys set)**
1. Enable on this browser. The permission prompt appears only after you press the button, and a subscription row is stored.
2. A reminder arrives with the tab closed. Clicking it opens `/warranty/<id>` and marks it read.
3. Block notifications in the browser: the app explains how to re-enable them.
4. Clear site data or unsubscribe: the next send gets 410 and the row is deleted.

**Server**
1. Run Section 8 of the cron SQL, then Section 4: expect HTTP 200 with counts. A wrong secret gives 401.
2. Check the function logs: JSON lines with counts only.

## 11. Remaining steps (each needs your explicit approval)

1. **A1.** `supabase migration repair --remote=yzgumypotgpvgfmhonsd --status applied 20261212000100 20261212000200`
2. **A2 (updated).** Dry run first; it must list `20261212000300` … `20261212001000`, then `20261213000100`. Then `supabase db push --remote=yzgumypotgpvgfmhonsd --skip-vault`. Never use `--prune`.
3. Set the function secrets in section 6.
4. Deploy `process-warranty-reminders` (`--use-api`), **after** step 2.
5. Create the Vault secrets and schedule the cron job (SQL sections 1 → 2 → 0 + 3 → 4).
6. Native: set `EAS_PROJECT_ID`, add FCM v1 (and APNs) credentials through EAS, and make a development build. Builds were not created, as instructed.
7. Run the section 10 checklist on a real Android device and a browser. Only after that can real delivery be called tested.
