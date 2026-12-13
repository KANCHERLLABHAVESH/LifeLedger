# Edge Function environment inventory

| | |
| --- | --- |
| Project | LifeLedger, Supabase Cloud `yzgumypotgpvgfmhonsd` |
| Prepared | 2026-12-13. Revised the same day after OCR moved to the device and AI extraction was replaced by the deterministic parser |
| Scope | Read-only inventory of the variables the five Edge Functions read. No secret values are recorded here. Nothing was deployed, created or changed. |
| Sources | `supabase/functions/_shared/server-environment.ts` (the single `Deno.env` reader for four functions), `supabase/functions/_shared/notification-config.ts`, `lib/admin/bootstrap.ts` (`ADMIN_BOOTSTRAP_ENV`), each function's `index.ts`, `docs/environment-setup.md`, function READMEs, `supabase/schedules/warranty-reminders.sql` |

Every name below appears in code. The documentation uses exactly the same 10 server-side names. No undocumented variable is read, and no documented variable is unused.

## 0. Retired variables (no longer read anywhere)

OCR now runs on the device: Google ML Kit on Android/iOS, and Tesseract.js plus PDF.js in the browser. Invoice extraction uses the deterministic parser in `lib/invoice-parser/parser.ts`. No function calls Google Document AI, Vertex AI or any other external OCR or AI API, so these seven variables are **not required and must not be configured**:

`GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_DOCUMENT_AI_PROJECT_ID`, `GOOGLE_DOCUMENT_AI_LOCATION`, `GOOGLE_DOCUMENT_AI_PROCESSOR_ID`, `VERTEX_AI_LOCATION`, `VERTEX_AI_MODEL_ID`.

- **If any was ever set** as an Edge Function secret in a project, delete it (with approval). If a Google service-account key was ever created, disable or delete it in Google Cloud IAM, because deleting the Supabase secret does not revoke the key.
- **`process-document-ocr` is retired.** It is replaced by `submit-document-ocr`, which only stores text recognised on the device.

## 1. How the functions read configuration

- `server-environment.ts` `read(name)` trims the value and treats empty as missing.
- **Supabase server credentials:** `supabaseServerEnvironment()` returns nothing unless **all three** values are present. Every function that calls it therefore needs all three, even when it uses only some.
- **Reminders:** `loadNotificationServerConfig()` (`process-warranty-reminders`) requires the cron secret and the Supabase environment. If either is missing it answers 500 with the missing *names* only; values are never echoed. It also answers 500 when the cron secret is shorter than 32 characters (`cronSecretProblem` in `lib/notifications/delivery.ts`), before any request authentication or service-role client is created.
- **Bootstrap:** `bootstrap-admin` passes `Deno.env.get` to `lib/admin/bootstrap.ts`, which reads the three `LIFELEDGER_ADMIN_*` names from `ADMIN_BOOTSTRAP_ENV`.
- **Other shared modules** read no environment variables: `lib/invoice-parser/parser.ts`, `lib/ai-extraction/*`, `lib/ocr/submission.ts`, `lib/ocr/validation.ts`, `lib/notifications/scheduler.ts` and `lib/security/shared-secret.ts`.

## 2. Complete inventory

Function abbreviations:

| Abbreviation | Function |
| --- | --- |
| OCR | `submit-document-ocr` |
| EXT | `extract-invoice-data` |
| DEL | `delete-account` |
| REM | `process-warranty-reminders` |
| BOOT | `bootstrap-admin` |

| # | Variable | Function(s) | Need | Provider of the value | Kind | When needed |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `SUPABASE_URL` | OCR, EXT, DEL, REM, BOOT | Mandatory | Supabase, injected into every Edge Function automatically | Non-secret config | Immediately (all functions) |
| 2 | `SUPABASE_ANON_KEY` | OCR, EXT, DEL use it to verify the caller's session. REM and BOOT need it only because the shared helper requires it | Mandatory | Supabase, injected automatically | Public key (not secret; still never logged) | Immediately (all functions) |
| 3 | `SUPABASE_SERVICE_ROLE_KEY` | OCR, EXT, DEL, REM, BOOT | Mandatory | Supabase, injected automatically | **Secret** (bypasses RLS; server-only) | Immediately (all functions) |
| 4 | `WARRANTY_REMINDER_CRON_SECRET` | REM | Mandatory (function answers 500 without it or when it is shorter than 32 characters) | You generate it (random, high entropy). The same value goes into Vault as `lifeledger_warranty_cron_secret` | **Secret** | Warranty reminders / scheduler |
| 5 | `EXPO_ACCESS_TOKEN` | REM | Optional | Expo account (access token) | **Secret** | Native push, only if Expo *Enhanced Push Security* is enabled for the project; otherwise unused |
| 6 | `WEB_PUSH_VAPID_KEYS_JSON` | REM | Optional; required for the `web_push` channel | You generate a VAPID key pair. The JSON holds the public and private JWK consumed by `@negrel/webpush`'s `importVapidKeys` | **Secret** (contains the private key) | Browser (Web Push) notifications only |
| 7 | `WEB_PUSH_VAPID_SUBJECT` | REM | Optional; required with #6 | You choose a contact URI (`mailto:` or `https:`) | Non-secret config | Browser (Web Push) notifications only |
| 8 | `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED` | BOOT | Optional; the function answers 404 unless it is exactly `true` | You (temporary operational switch) | Non-secret config | Only during the one-time admin bootstrap; remove afterwards |
| 9 | `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET` | BOOT | Mandatory when enabled (at least 32 characters, otherwise 503) | You generate it | **Secret** | Only during the one-time admin bootstrap; delete afterwards |
| 10 | `LIFELEDGER_ADMIN_EMAIL` | BOOT | Mandatory when enabled (otherwise 500 after authentication) | You: the primary admin's sign-in email | Non-secret, but **personal data**; keep server-side | Only during the one-time admin bootstrap; remove afterwards |

When a Web Push value is missing, only that delivery fails, with the message "Web Push server configuration is missing". The in-app and native channels keep working.

### Per-function summary

| Function | Mandatory | Optional |
| --- | --- | --- |
| `submit-document-ocr` | 1, 2, 3 | none |
| `extract-invoice-data` | 1, 2, 3 | none |
| `delete-account` | 1, 2, 3 | none |
| `process-warranty-reminders` | 1, 2, 3, 4 | 5; 6 + 7 (Web Push) |
| `bootstrap-admin` | 1, 2, 3; 8-10 while enabled | none (off by default) |

## 3. Grouped by credential family

| Family | Variables | Notes |
| --- | --- | --- |
| **Supabase server credentials** | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Injected by Supabase; do not set them by hand. Not verified for this project: whether the injected keys are the legacy JWT keys these names refer to. Once functions are deployed, check that the names appear in `supabase secrets list --remote=yzgumypotgpvgfmhonsd`. |
| **OCR and invoice extraction** | None | On-device or in-browser OCR plus the deterministic parser. There are no provider credentials, quotas or costs. |
| **Expo push** | `EXPO_ACCESS_TOKEN` (optional) | Android (FCM) and iOS (APNs) delivery credentials are uploaded to Expo, **not** set as Edge Function secrets. |
| **Web Push (VAPID)** | Server: `WEB_PUSH_VAPID_KEYS_JSON`, `WEB_PUSH_VAPID_SUBJECT`. Client (`.env`, public): `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | The client public key must be the public half of the same pair as the server JSON. An HTTPS origin is required. |
| **Cron authentication** | `WARRANTY_REMINDER_CRON_SECRET` | Checked in constant time against the `x-cron-secret` header (`lib/security/shared-secret.ts`). The scheduler reads the same value from Vault. |
| **Admin bootstrap** | `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED`, `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET`, `LIFELEDGER_ADMIN_EMAIL` | Temporary. The caller sends the secret in the `x-lifeledger-bootstrap-secret` header (a header name, not a variable). |

## 4. Related configuration that is *not* an Edge Function variable

| Name | Where | Purpose |
| --- | --- | --- |
| `lifeledger_supabase_url`, `lifeledger_publishable_key`, `lifeledger_warranty_cron_secret` | Supabase **Vault** secrets read by `supabase/schedules/warranty-reminders.sql` | Used by pg_cron/pg_net to call `process-warranty-reminders`. The cron secret must equal `WARRANTY_REMINDER_CRON_SECRET`. Vault currently has no `lifeledger_%` secrets (pre-flight). |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY`, `EXPO_PUBLIC_WEB_URL`, `EAS_PROJECT_ID` | Root `.env` (app build, public) | Client configuration. Never put any server secret here. Deployed functions do not read the root `.env`. |
| `public/ocr/*` | Web build (static files, Git-ignored) | Self-hosted Tesseract.js worker and engine, English language data, and the PDF.js worker. Generated by `npm run ocr:web-assets`. These are not configuration and not secret. |
| `x-cron-secret`, `x-lifeledger-bootstrap-secret` | HTTP request headers | Carry the cron and bootstrap secrets; they are not environment variables. |
| `verify_jwt = false` for `process-warranty-reminders` | `supabase/config.jsonc` | Gateway setting, not a variable. `bootstrap-admin` is deployed with `--no-verify-jwt` per its README. All other functions keep JWT verification. |

## 5. Current state and what is needed when

| Stage | Variables to set (Dashboard → Edge Functions → Secrets) | Status |
| --- | --- | --- |
| Any function deployment | 1-3 (automatic) | Injected by the platform; verify the names after the first deploy |
| OCR and invoice extraction live | None | Ready once migrations are applied and the two functions are deployed |
| Account deletion live | None beyond 1-3 | Ready once deployed |
| Reminders live | 4; optionally 5; 6 + 7 for browsers; plus the three Vault secrets | Not set |
| One-time admin bootstrap | 8-10, then remove them | Not set (intentionally) |

Production facts as of 2026-12-13: no Edge Functions are deployed, and Vault has no LifeLedger secrets.

Not verified: which Edge Function secret *names* already exist. Check with `supabase secrets list --remote=yzgumypotgpvgfmhonsd`, which shows names and digests, never values. If any retired `GOOGLE_*` or `VERTEX_AI_*` name appears, plan its deletion as an approved change.

## 6. Handling rules

- Enter secret values only in the Supabase Dashboard, or in a CLI prompt that does not echo them. Never put them in `.env`, source files, docs, tickets, chat or shell history.
- `supabase secrets set NAME=value` puts the value on the command line and in shell history; prefer the Dashboard.
- No function logs or returns these values. Configuration errors report variable names or fixed messages only.
- Rotate `WARRANTY_REMINDER_CRON_SECRET` in both places together (the Edge secret and Vault). Delete the three `LIFELEDGER_ADMIN_*` values right after the bootstrap.
