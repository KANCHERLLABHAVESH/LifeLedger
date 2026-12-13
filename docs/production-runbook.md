# LifeLedger production runbook (Supabase Cloud `yzgumypotgpvgfmhonsd`)

Every step marked **APPROVAL** changes production and must be explicitly approved before it is run.
Steps marked *read-only* change nothing. Never paste secret values into chats, tickets, commits or
shell history; enter them in the Supabase Dashboard.

## 0. State verified on 2026-12-13 (read-only, public API with the publishable key)

| Area | Remote state |
| --- | --- |
| Project / Auth | Reachable; Auth health 200 |
| Migrations 0001 + 0002 | All columns present on all 7 tables |
| Migrations 0003-0010 | **Entirely absent** (0 of their columns, functions and tables). No partial application. |
| Migration history | Not visible through the public API (UNVERIFIED; previously observed missing) |
| Policies, triggers, constraints, bucket | Not visible through the public API (UNVERIFIED; check with step 2) |
| Edge Functions | None deployed (all five return 404 NOT_FOUND) |

Consequence: the current app code needs 0003-0009 (for example `products.serial_number`, OCR and
notification columns), so those features cannot work against production until the migrations are applied.

## 1. Prerequisites (operator's own terminal)

Supabase CLI **3.6.0**: migration commands target a *local* database unless `--remote=<ref>` is given, and
`db push` updates Vault from `config.jsonc` unless `--skip-vault` is given. Every command below carries both where relevant.

```sh
supabase login                                   # interactive; token stays in the OS credential store
supabase link --project-ref yzgumypotgpvgfmhonsd # local link only; if it prompts for the DB password, type it there, never elsewhere
supabase migration list --remote=yzgumypotgpvgfmhonsd  # read-only
```

## 2. Pre-flight checks (*read-only*)

Run `supabase/snippets/preflight-readonly-checks.sql` in the Dashboard SQL Editor. Expected for a
database at exactly 0001 + 0002 (validated against a local replica):

| Section | Expected |
| --- | --- |
| A | `history_table_exists = false` (if `true`, list it and stop: reconcile versions first) |
| B | 7 tables, all `rls_enabled = true`; policies 4 each, `notification_logs` 1 |
| C | 25 policies named `<table>_<select|insert|update|delete>_own` (logs: select only) |
| D | bucket `lifeledger-documents`, `public = false`, `20971520`, 5 MIME types; 4 `lifeledger_documents_*_own` policies |
| E | public functions `handle_new_user` (security definer) and `set_updated_at`, both `search_path=""`; trigger `on_auth_user_created` + 6 `*_set_updated_at` |
| F | 41 public constraints (17 check, 11 foreign key, 7 primary key, 6 unique); 22 indexes; only 0001 indexes (for example `notification_logs_due_idx`), no `warranties_expiry_reminders_idx` / `notification_logs_reminder_dedupe_idx` |
| G | `later_columns = 0`, `later_functions = 0`, `later_tables = 0` |
| H | `prefs_violating_0006 = 0`, `logs_violating_0006 = 0` (otherwise 0006 rolls back; fix data first, with approval) |
| I | Row counts: record them for post-migration comparison |

Any difference in A-G means a manually created or partially applied object: stop and reconcile.

## 3. Backup (*APPROVAL for the dump location; required before step 5*)

1. Dashboard → Database → Backups: note the plan's daily backups / PITR window (availability depends on the plan;
   PITR is a paid add-on; verify in the Dashboard rather than assuming). If none is available, the logical dump below is mandatory.
2. Logical dump to an encrypted location **outside the repository** (contains personal data). `supabase db dump`
   requires Docker, so use native `pg_dump` 18: exact PowerShell commands in
   `docs/production-migration-readiness.md` section 12.3, step 2.
3. Storage files are not in the database dump. Note `stored_files` from section I; migrations never touch Storage objects.

## 4. Record history for 0001 and 0002 (**APPROVAL**)

Only if step 2 matched exactly (A-G). Inserts two rows into `supabase_migrations.schema_migrations`; no schema change.

```sh
supabase migration repair --remote=yzgumypotgpvgfmhonsd --status applied 20261212000100 20261212000200
supabase migration list --remote=yzgumypotgpvgfmhonsd   # expect 0001, 0002 applied on remote; 0003-0010, 20261213000100 and 20261213000200 local only
```

## 5. Apply 0003-0010, 20261213000100 and 20261213000200 (**APPROVAL**)

```sh
supabase db push --remote=yzgumypotgpvgfmhonsd --dry-run --skip-vault   # must list exactly 20261212000300 ... 20261212001000, then 20261213000100 and 20261213000200; nothing else
supabase db push --remote=yzgumypotgpvgfmhonsd --skip-vault
```

Each migration runs in its own transaction: if one fails, it rolls back completely and later ones do
not run. Validated locally on a 0001+0002 database containing existing rows: all eight 2026121200xxxx
migrations apply, row counts unchanged, legacy values preserved. 20261213000100 (added with the
notification completion work) was reviewed and is covered by static tests, but has not been applied
to any database yet; it only adds defaulted/nullable columns, one check and one index. 20261213000200 (admin dashboard) was applied to a local disposable PostgreSQL 18 database
on top of all earlier migrations (re-run safe) and passed 45 local behaviour checks; it has not been applied to Supabase.

| Migration | Touches existing data? | Rollback if needed after success |
| --- | --- | --- |
| 0003 | Adds nullable columns, `duration_unit` default `months` | Forward-fix; drop added columns only from backup-verified state |
| 0004 | Adds OCR columns; narrows client column grants on `documents` | Re-grant previous privileges / forward-fix |
| 0005 | Adds AI columns; server-only confirm RPC | Drop function + columns (no user data written yet) |
| 0006 | Replaces `reminder_days` checks (0..365), new default `{30,15,7,1,0}`; adds log columns, dedupe index, RPC | Forward-fix; restore from backup for data issues |
| 0007 | Revokes client access to `device_tokens` (RPC only) | Re-grant if the app breaks (it uses the RPCs) |
| 0008 | Adds `timezone` + validation trigger | Drop trigger/column |
| 0009 | Profile settings columns, field-validation trigger, sign-up metadata clamp, email sync, storage usage | Restore 0001 `handle_new_user` body; drop new triggers/functions |
| 0010 | New `user_roles`, `admin_audit_log`, role functions | Drop the two tables and four functions (no user data elsewhere) |
| 20261213000200 | Admin dashboard: eight admin-only `admin_*` RPCs (security definer, `assert_admin()` first, execute granted to `authenticated` only), four private helpers, widens `admin_audit_log` action/outcome checks, one index. No table data changed | Drop the twelve functions and the index; restore the two original audit checks only if no new audit rows exist (append-only rows cannot be removed) |
| 20261213000100 | Adds per-device push tracking columns (`delivered_device_ids`, `push_retry_device_ids`, `push_attempts`, `push_retry_at`) with defaults, one check, one partial index; no grants | Drop the four columns and the index (function must be redeployed from the previous version first) |

Post-checks (*read-only*): rerun sections G (expect non-zero now) and I (counts unchanged), then
`supabase migration list --remote=yzgumypotgpvgfmhonsd` (all twelve applied).

## 6. Edge Function secrets (**APPROVAL**, Dashboard → Edge Functions → Secrets)

| Secret | Used by | Notes |
| --- | --- | --- |
| `WARRANTY_REMINDER_CRON_SECRET` | reminders | ≥ 32 random chars; same value goes into Vault (step 8) |
| `EXPO_ACCESS_TOKEN` | reminders | Only if Expo enhanced push security is enabled |
| `WEB_PUSH_VAPID_KEYS_JSON`, `WEB_PUSH_VAPID_SUBJECT` | reminders | Private VAPID key pair (public key is already `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY`); subject `mailto:` or https URL |
| `LIFELEDGER_ADMIN_EMAIL`, `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET`, `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED` | bootstrap-admin | Temporary: only for step 9 |

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase.

OCR and invoice extraction need no secrets. OCR runs on the device (ML Kit, or Tesseract.js/PDF.js in the browser), and extraction uses the deterministic parser. Do **not** create any `GOOGLE_*` or `VERTEX_AI_*` secrets.

## 7. Deploy Edge Functions (**APPROVAL**)

```sh
supabase functions deploy submit-document-ocr --remote=yzgumypotgpvgfmhonsd --use-api        # JWT verified; stores on-device OCR text
supabase functions deploy extract-invoice-data --remote=yzgumypotgpvgfmhonsd --use-api       # JWT verified
supabase functions deploy delete-account --remote=yzgumypotgpvgfmhonsd --use-api             # JWT verified
supabase functions deploy process-warranty-reminders --remote=yzgumypotgpvgfmhonsd --use-api # verify_jwt=false (config.jsonc); x-cron-secret gate
```

Read-only check afterwards: `GET` on each function returns 405/401 instead of 404.

`--use-api` bundles on Supabase's servers. Without it the CLI needs Docker, which this workstation cannot use. Never add `--prune`: it deletes remote functions that are missing locally.

## 8. Reminder schedule (**APPROVAL**)

Requires step 5 (incl. 20261213000100 and 20261213000200), the step 6 secrets and the step 7 deploy of
`process-warranty-reminders`. Everything is in `supabase/schedules/warranty-reminders.sql`; run one
section at a time in the SQL Editor:

1. Section 1: create the three Vault secrets (`lifeledger_supabase_url`, `lifeledger_publishable_key`,
   `lifeledger_warranty_cron_secret`); prefer the Vault UI. Values are typed in the editor, never saved in files.
2. Section 2: check names and lengths (cron secret >= 32; URL `https://`, no trailing slash).
3. Section 0 + Section 3: enable pg_cron/pg_net and schedule the job (every 15 minutes, 120 s timeout).
4. Section 4: verify `cron.job`, `cron.job_run_details` and the HTTP responses in `net._http_response`
   (200 with JSON counts; 401 = secret mismatch; 500 = function secrets incomplete).
5. Pause / resume / remove: Sections 5, 6, 7. Manual one-off run: Section 8.

## 9. One-time admin bootstrap (**APPROVAL**)

1. The primary admin signs up in the app (or is invited from Dashboard → Authentication) and confirms the email.
   Ensure "Confirm email" is enabled in Auth settings (do not change it without approval).
2. Set secrets: `LIFELEDGER_ADMIN_EMAIL` (the admin's address), `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET`
   (generate locally, e.g. `openssl rand -base64 48`), `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED=true`.
3. Deploy for the bootstrap window only:
   `supabase functions deploy bootstrap-admin --remote=yzgumypotgpvgfmhonsd --use-api --no-verify-jwt`
   (the function has its own gates: disabled → 404, ≥ 32-char secret compared in constant time; this avoids
   sending any service-role key from a terminal).
4. Invoke exactly once (read the secret from a prompt so it never enters shell history):
   ```sh
   read -rs BOOTSTRAP_SECRET && curl -sS -X POST \
     -H "x-lifeledger-bootstrap-secret: $BOOTSTRAP_SECRET" \
     https://yzgumypotgpvgfmhonsd.supabase.co/functions/v1/bootstrap-admin; unset BOOTSTRAP_SECRET
   ```
   Expected `{"status":"granted",...}`; `missing_user` / `email_unconfirmed` → finish step 1 and retry.
5. Verify (SQL Editor): `select role, granted_by, granted_at from public.user_roles where role = 'admin';`
   and `select outcome, occurred_at from public.admin_audit_log order by occurred_at desc limit 5;`
6. **Immediately**: delete `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED` and `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET`,
   then `supabase functions delete bootstrap-admin --remote=yzgumypotgpvgfmhonsd`.
7. Verify closed: the same POST returns 404.

## 10. Push credentials (configuration, not EAS changes in this phase)

- Android: FCM v1 service-account credentials uploaded to Expo for the app's EAS project.
- iOS: APNs key (Apple Developer account) uploaded to Expo; real device required.
- Web Push: HTTPS origin (`EXPO_PUBLIC_WEB_URL`), VAPID pair as above, service worker served from the web origin.
