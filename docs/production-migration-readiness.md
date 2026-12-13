# LifeLedger: production migration readiness

> **Update (2026-12-13):** migration `20261213000100_add_push_delivery_tracking.sql` was added after this audit (warranty notification completion). The expected dry-run list is now `20261212000300` … `20261212001000` followed by `20261213000100`. See `docs/warranty-notification-completion-report.md`. Migration `20261213000200_add_admin_analytics.sql` (web admin dashboard) was added afterwards; the dry run must now end with `20261213000100`, `20261213000200`. See `docs/admin-dashboard-completion-report.md`.

| | |
| --- | --- |
| Project | LifeLedger, Supabase Cloud `yzgumypotgpvgfmhonsd` (ap-southeast-2) |
| Prepared | 2026-12-13 |
| Scope | Audit and plan only. Nothing in this document has been run against production. |
| Inputs | All ten migration files (read in full); production pre-flight findings supplied 2026-12-13; earlier read-only probes; local tests on PostgreSQL 18; a local rehearsal of the exact Supabase CLI 3.6.0 repair → dry-run → push sequence (section 12) |

Status labels used: **Verified (prod)** = from your read-only production results; **Verified (local)** = tested on a disposable local database; **Unverified** = not yet confirmed.

## 1. Executive summary

**Final preparation update (2026-12-13):** reread migrations 0003-0010 and the production pre-flight findings. No Supabase production operation was executed for this update. The reviewed migration sequence is `003 → 004 → 005 → 006 → 007 → 008 → 009 → 010`: 005 consumes fields/workflows from 003/004; 007 depends on 006; 008 follows 007's column-grant model; 009/010 extend the base schema. The numeric filename order respects these dependencies. Precision (verified locally): 007 *fails* without 006 (hard DDL dependency), whereas 005 *applies* without 003 because its references sit inside a PL/pgSQL body checked only at run time; version order is what guarantees the function works. The CLI applied the files in version order in the rehearsal. The root environment-file check found `.env` only; no environment files were created or changed.

- Production has the expected objects from 0001 and 0002 (seven base tables with RLS and 25 expected public policies); zero application records and zero stored files. Migration history is absent, and no partial objects from 0003-0010 were detected. **Verified (prod, latest pre-flight).**
- 0003-0010 are additive and apply cleanly, in order, on a database at the 0001+0002 state, both empty and with representative existing rows. Row counts are unchanged. **Verified (local).**
- The migration history table is missing. The supported fix is `supabase migration repair --remote=<ref> --status applied` for 0001 and 0002 only (section 4). **Rehearsed locally with CLI 3.6.0** on a database in production's exact state: it created the history table and recorded both versions without executing their SQL (public relations, policies, functions and triggers unchanged).
- **CLI 3.6.0 syntax correction:** `--linked` is not a documented flag in 3.6.0, and migration commands are **local by default**. Every production command must carry `--remote=$ProjectRef`. `db push` also updates Vault secrets from `config.jsonc` unless `--skip-vault` is given (none are configured; the flag is still required here). `supabase db dump` needs Docker, so backups use native `pg_dump` (section 7).
- **0006 hardened (2026-12-13):** the legacy status check is now removed by definition, not only by name. Locally, with a differently named legacy check, the previous 0006 applied *without any error* yet left `processing` blocked; the hardened 0006 accepts it.
- 0006 does add an upper limit of 365 days to `reminder_days` and allows 0 (expiry day) for the first time. That is consistent with the app, which offers only 30/15/7/1/0, and with your data (0 violations).
- 0009's long-name fix never rewrites or deletes existing data. New sign-ups store a display name clamped to 100 characters, while the original stays in `auth.users.raw_user_meta_data`.
- 0010 (admin roles) passes all checks: no client write path, append-only audit log, service-role-only bootstrap, serialised concurrent runs, no passwords or secrets.
- **Still to confirm before execution:** backup/PITR status. The latest pre-flight confirms `postgres` privileges on `auth.users`, policy inventory, PostgreSQL 17.12, and email confirmation. No production command was run during this preparation.
- A tested rollback script (Appendix A) restores the exact 0001+0002 catalog. That was checked by comparing 813 catalog lines.

## 2. Current production database state

| Item | State | Source |
| --- | --- | --- |
| 0001 + 0002 objects | Present: 7 tables with RLS, base indexes, keys, constraints, triggers | Verified (prod) |
| `documents.notes` (0002) | Present | Verified (prod) |
| Reminder-day checks | Existing 0001 checks; 0006 replaces checks referencing `reminder_days` | Verified (prod / SQL inspection) |
| Storage bucket | `lifeledger-documents`: private, 20 MiB, expected MIME types, 4 policies | Verified (prod) |
| Objects from 0003-0010 | 0 columns, 0 functions, 0 tables | Verified (prod) |
| `supabase_migrations.schema_migrations` | Does not exist | Verified (prod) |
| Application rows / stored files | 0 / 0 | Verified (prod) |
| Data compatibility (section H) | 0 violations | Verified (prod) |
| `supabase_vault` | 0.3.2 installed; no `lifeledger_%` secrets | Verified (prod) |
| `pg_cron`, `pg_net` | Available but disabled | Verified (prod) |
| Edge Functions | None deployed (all returned 404) | Verified (prod, public API probe 2026-12-13) |
| Expected public policy inventory | All 25 expected policies exist | Verified (prod) |
| Notification status constraint | Allows scheduled, sent, failed, cancelled; not processing | Verified (prod, latest pre-flight). The constraint **name** was not part of the findings supplied for the final update; 0006 no longer depends on it |
| `postgres` privileges on `auth.users` | Required privileges are true | Verified (prod) |
| Email confirmation | Enabled | Verified (prod) |
| PostgreSQL / current role | 17.12 / `postgres` | Verified (prod) |
| Backups / PITR | Not reported | **Unverified** (blocker) |
| Number of `auth.users` | Not reported here; relevant only to optional future admin bootstrap | Unverified (not a migration blocker) |

Expected values for a Supabase (Postgres 15/17) database at 0001+0002: **41 constraints** (17 check, 11 foreign key, 7 primary key, 6 unique; NOT NULL is not counted) and **22 indexes**.

## 3. Migration-by-migration assessment

Notes that apply to every file:
- None contains a statement that cannot run in a transaction (no `CONCURRENTLY`, `ALTER TYPE … ADD VALUE`, `VACUUM`).
- The Supabase CLI applies each file and its history row in a single transaction, so a failure rolls that file back completely and stops later files. **Verified locally with CLI 3.6.0:** with a conflicting object planted for 0006, 0003-0005 committed and were recorded, 0006 left no trace (not even its first statement), and 0007+ did not run.
- No migration requires a new extension. 0001 uses `pgcrypto`, which Supabase pre-installs; `create extension if not exists` makes that a no-op.

### 0001 `initial_schema`: already applied (do not run)
- **Creates:**
  - tables `profiles`, `documents`, `products`, `warranties`, `notification_preferences`, `notification_logs`, `device_tokens` (L14-103)
  - 9 indexes (L105-113)
  - `set_updated_at` + 6 triggers (L3-12, L115-120)
  - `handle_new_user` (security definer) + `on_auth_user_created` on `auth.users` (L122-142)
  - RLS on all 7 tables and 25 owner-only policies (L144-183)
  - bucket upsert (L185-191) and 4 storage policies (L193-201)
- **Grants:** none explicit; Supabase's default table privileges for `anon` / `authenticated` remain, with RLS as the boundary.
- **Rerunnable:** **No.** Plain `create table`, `create trigger` and `create policy` would fail with "already exists".
- **Action:** record as applied through migration repair (section 4). Never run it again.

### 0002 `add_document_notes`: already applied
- `documents.notes text`, guarded by `add column if not exists`.
- **Rerunnable:** yes (no-op). **Action:** record as applied with 0001.

### 0003 `add_product_warranty_details`
- **products:** `serial_number`, `category`, `purchase_date`, `purchase_price numeric(12,2)`, `merchant_name`, `description`, `product_image_path`; checks `products_purchase_price_nonnegative`, `products_image_path_owner` (path must start with the owner's id); indexes `products_user_category_idx`, `products_user_purchase_date_idx`.
- **warranties:** `provider_name`, `warranty_type`, `duration_unit text not null default 'months'`, `terms`, `notes`; checks `warranties_type_valid`, `warranties_duration_unit_valid`.
- **Depends on:** 0001. **Rerunnable:** no.
- **Safe on current DB:** yes. All new columns are nullable or defaulted, and the checks only look at new columns.
- **Failure scenarios:** objects with the same names already existing (ruled out: 0 later columns).

### 0004 `add_document_ocr_results`
- **documents:** `extracted_text`, `extraction_error`, `extraction_started_at`, `extraction_completed_at`; size checks.
- **Grants:** revokes table-level `insert, update` on `documents` from `authenticated`. It then grants column-level insert on 10 columns and update on 7 columns, so OCR fields stay server-owned.
- **Depends on:** 0001 (and 0002's `notes` appears in the grant list). **Rerunnable:** no.
- **Safe:** yes. The app only writes the granted columns.
- **Note:** `anon` keeps Supabase's default privileges, but no policy targets `anon`, so RLS still blocks it. That was true before this migration as well.

### 0005 `add_ai_invoice_extraction`
- **documents:** `ai_extraction_status text not null default 'not_requested'` (with check), `ai_extraction_data jsonb`, `ai_extraction_error`, `ai_extraction_started_at`, `ai_extraction_completed_at`, `ai_extraction_confirmed_at`; size checks.
- Re-applies 0004's grants (idempotent statements).
- **Function:** `confirm_document_ai_extraction(uuid, uuid, jsonb)`, security definer with `search_path ''`. Execute is granted to `service_role` only (L181-182).
- **Depends on:** 0003 (inserts `products.serial_number`, `purchase_price`, `merchant_name`, `warranties.provider_name`, `duration_unit`, `terms`) and 0004 (`extraction_status` workflow). **Rerunnable:** no (`add column`).
- **Failure scenario (runtime, not migration time):** L63 runs `select … from auth.users … for update`, which needs UPDATE privilege on `auth.users` for the function owner (`postgres`). Migration succeeds regardless, because PL/pgSQL is checked at run time. Confirm the privilege with check B2.

### 0006 `add_notification_delivery`
- **notification_preferences:** `warranty_reminders_enabled bool default true`, `expired_follow_up_days int`, `notification_channels text[] default {in_app}`.
  - A DO block (L8-19) drops **every** check constraint whose definition mentions `reminder_days`. In production that is exactly 0001's three.
  - Adds combined `notification_preferences_reminder_days_valid` (L23-24), plus follow-up and channel checks.
  - New default `{30,15,7,1,0}`.
- **notification_logs:** 13 columns (`reminder_key`, `warranty_expiry_date`, `title`, `body`, `channels`, `read_at`, `attempts`, `processing_started_at`, `next_attempt_at`, `last_error`, `provider_receipts`, `receipt_check_at`, `receipt_check_attempts`).
  - The base migration's unnamed check is PostgreSQL-named `notification_logs_status_check`; the production pre-flight reports this exact name and its four allowed values (`scheduled`, `sent`, `failed`, `cancelled`).
  - The DO block on `notification_logs` finds and removes every check whose definition references the standalone `status` column (so it also handles a differently named legacy check). The following `ALTER TABLE` explicitly drops `notification_logs_status_check` if present and recreates that exact name with `processing` added. This replacement is effective whether production's constraint is named as expected or has another name.
- **Indexes:** `warranties_expiry_reminders_idx`, unique `notification_logs_reminder_dedupe_idx`, `notification_logs_retry_idx`, `notification_logs_receipts_idx`.
- **Grants and policies:** clients may update only `notification_logs.read_at` (new policy `notification_logs_update_read_own`).
- **Function:** `register_device_token(text, text)`, security definer, execute for `authenticated` only.
- **Depends on:** 0001. **Rerunnable:** no.
- **Failure scenarios:**
  - (a) Any row violating the new checks. Production has 0 rows; check H reported 0.
  - The latest pre-flight confirms the exact legacy name and four-state definition; the migration's definition-based removal is an additional safeguard. After migration, `notification_logs_status_check` accepts `scheduled`, `processing`, `sent`, `failed`, and `cancelled`.
  - (c) The unique dedupe index cannot conflict with existing rows: their new key columns are NULL, and NULLs are distinct.

### 0007 `lock_notification_client_access`
- **Grants:** revokes table `update` on `notification_preferences` from `authenticated`, then grants update on 5 columns.
  - Revokes **all** on `device_tokens` from `public, anon, authenticated`; clients use RPCs only.
- **Function:** `remove_device_token(text)`, security definer, `authenticated` only.
- **notification_logs:** `provider_receipt_results jsonb not null default '[]'` with check.
- **Depends on:** 0006 (columns in the grant list). **Rerunnable:** no.
- **Safe:** yes. The app uses `register_device_token` / `remove_device_token`, and the scheduler uses the service role.

### 0008 `add_notification_timezone`
- `notification_preferences.timezone` with format check.
- `validate_notification_timezone()` (invoker) and trigger `notification_preferences_validate_timezone`, which checks against `pg_timezone_names`.
- `grant update (timezone)` to `authenticated`.
- **Depends on:** 0007's column-grant model. **Rerunnable:** no. **Safe:** yes (nullable; NULL means UTC fallback).

### 0009 `add_profile_settings`
- **profiles:** `preferred_currency` (ISO-4217 format check), `date_format text not null default 'system'` (check).
- **Validation trigger:** `validate_profile_fields()` + trigger `profiles_validate_fields` (L39-42).
  - It enforces name ≤ 100 characters and a safe avatar (https or the owner's own `/profile/` folder), **only when that field is written**.
- **Sign-up:** replaces `handle_new_user` (L45-65) to clamp sign-up metadata.
- **Grants:** revokes `insert, update, delete` on `profiles` from `anon, authenticated` and grants update on 4 columns. `id`, `email` and timestamps become server-owned.
- **Email sync:** `sync_profile_email()` + trigger `on_auth_user_email_updated` **on `auth.users`**.
- **Storage usage:** `get_my_storage_usage()` (security definer; reads only the caller's folder).
- **Depends on:** 0001. **Rerunnable:** no (`add column`, and `create trigger on_auth_user_email_updated` has no `drop … if exists`).
- **Failure scenario:** creating a trigger on `auth.users` needs TRIGGER privilege (or ownership).
  - 0001 created one successfully, so it is expected to work, but Supabase has narrowed access to the `auth` schema over time.
  - Confirm with check B2. If refused, the whole migration rolls back and nothing changes.

### 0010 `add_admin_roles`
- **Tables:** `user_roles` (PK `user_id` → `auth.users` on delete cascade; role `admin|user`) and `admin_audit_log` (identity PK; no FK, so history survives deletion; size-checked `details`); index on `occurred_at`.
- **Functions:** `is_admin()`, `get_my_role()`, `bootstrap_admin(text)`, `prevent_admin_audit_log_change()`.
- **Triggers:** append-only triggers on the audit log.
- **Policies:** 2.
- **Depends on:** 0001 (`auth.users`) only.
- **Rerunnable:** **yes**. Uses `if not exists`, `create or replace` and `drop … if exists`; applied twice locally.
- Details in section 5.3.

## 4. Migration-history recommendation

**Prepared only; no commands below were run.** In PowerShell, from the repository root:

```powershell
$ProjectRef = 'yzgumypotgpvgfmhonsd'
# Local CLI context only; this links the working folder to the stated project.
supabase link --project-ref $ProjectRef
```

**Inspection only (read-only against production):**

```powershell
supabase migration list --remote=$ProjectRef
```

After verifying the linked project and the existing schema findings, this first command is a **production metadata change** and requires approval. It records migration history only and does not execute migration SQL:

```powershell
supabase migration repair --remote=$ProjectRef --status applied 20261212000100 20261212000200
```

**Inspection only (read-only against production):** confirm that only 0001/0002 now show applied, then check the pending plan:

```powershell
supabase migration list --remote=$ProjectRef
supabase db push --remote=$ProjectRef --dry-run --skip-vault
# Proceed only if the dry run lists exactly 20261212000300 through 20261212001000, then 20261213000100 and 20261213000200, in order:
```

Only after that exact dry-run result is reviewed and separately approved, apply the migrations (**production schema change**):

```powershell
supabase db push --remote=$ProjectRef --skip-vault
```

The repair records versions 0001 and 0002 as applied; it does not execute their SQL. The dry run inspects the plan and applies no schema. The final `db push` executes pending migration SQL and changes production.

- **What it does.** `migration repair` creates `supabase_migrations.schema_migrations` if it is missing and inserts a history row for each named version. It does **not** run the SQL, so existing objects are untouched.
- **Why this approach.**
  - It is the CLI's supported mechanism for "this migration is already reflected in the remote schema".
  - Without it, `db push` would try to run 0001 and fail on `create table public.profiles`.
- **Alternatives rejected:**
  - `supabase db pull`, which would write a new baseline migration that duplicates 0001/0002.
  - Hand-written `insert` into the history table, which is unsupported and depends on the internal table format.
  - Applying 0003-0010 in the SQL Editor, which leaves history permanently out of step.

**Risks and mitigations:**

| Risk | Mitigation |
| --- | --- |
| Marking 0001 as applied when production differs subtly (a missing policy, for example) hides the drift permanently | Repair only after the section 2 checks and B4 match exactly |
| Repairing the wrong versions (for example including 0003) would make `db push` skip a migration that never ran | Name only `20261212000100` and `20261212000200`; confirm with `migration list` and the dry run |
| Repair stores the *local file's* statement text in the history rows (observed locally: 64 statements for 0001) without executing it | Informational; `db push` compares versions. Another reason to repair only after the schema has been verified to match |
| A migration command without `--remote` targets a **local** database in CLI 3.6.0 | Every production command here carries `--remote=$ProjectRef`; the CLI prints `Target:` first: stop if it does not name the production project |
| `supabase link` may report differences in `config.jsonc` | Do **not** run `supabase config push`; it would change live Auth settings |

## 5. Detailed reviews

### 5.1 Migration 0006: reminder-day validation

| Rule | 0001 (current production) | 0006 |
| --- | --- | --- |
| Count | `cardinality between 1 and 10` (`…_check`) | same |
| No NULL elements | `array_position(…, null) is null` (`…_check1`) | same |
| Lower bound | `0 < all(…)`: rejects 0 (`…_check2`) | `0 <= all(…)`: **allows 0 (expiry day)** |
| Upper bound | none | **`365 >= all(…)`: new limit** |
| Default | `{30,7,1}` | `{30,15,7,1,0}` |
| Follow-up | n/a | `expired_follow_up_days` null or 1-365 |

- **Consistency:**
  - The app offers only `[30, 15, 7, 1, 0]` (`src/app/(app)/notification-preferences.tsx` L11), i.e. at most 5 values, and a 30-day follow-up. The scheduler default is identical (`lib/notifications/scheduler.ts` L1-2).
  - Today's production rule rejects the app's "Expiry day" (0) option, so 0006 is **required** before notifications go live.
  - The 365 cap cannot reject current data: 0 rows, and check H reported 0.
  - The DO block keys on constraint definitions rather than names, so it removes the three checks whatever they are named.

### 5.2 Migration 0009: existing data

- No `update` or `delete` statements, and no validated CHECK on `full_name` or `avatar_url`. A test in `lib/supabase/__tests__/migrations.test.ts` guards against reintroducing one.
- Existing long names stay as they are. Locally, a 150-character legacy name survived the migration, and unrelated updates on that row (email sync, currency change) still worked.
- Writing a new name over 100 characters is rejected with `23514`.
- **New sign-ups:** the display name is trimmed and cut to 100 characters; a blank name becomes NULL; a non-https avatar is dropped.
  - This is a deliberate transformation of *incoming* metadata only. The original provider value is preserved in `auth.users.raw_user_meta_data`.
  - Without it, a sign-up with a long name would fail outright.
- With 0 profiles in production today, no existing row is affected.

### 5.3 Migration 0010 and bootstrap-admin

| Control | Implementation | Evidence |
| --- | --- | --- |
| No client role assignment | `revoke all` on `user_roles` / `admin_audit_log` from `public, anon, authenticated` (L25, L45); only `select` re-granted | Local: insert, upsert, update, delete by user and by admin all rejected (`42501`) |
| RLS | `user_roles`: own row or admin (L106); audit log: admin only (L111) | Local: normal user sees 0 rows; admin sees all |
| Audit immutability | `revoke update, delete, truncate … from service_role` (L48) plus BEFORE UPDATE/DELETE and TRUNCATE triggers (L62, L67) that raise for every role, owner included | Local: owner `delete`/`truncate` blocked |
| Bootstrap authorization | `bootstrap_admin` executable by `service_role` only (L170-171); Edge Function requires `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED` to be exactly `true` (bootstrap.ts L46, otherwise 404 at L108) and a ≥ 32-character secret compared in constant time (L22, L117) | Jest: 36 tests |
| Email source | Server config only; the request body is never read (L129) | Jest test with a hostile body |
| Confirmed accounts only | `email_unconfirmed` unless `email_confirmed_at` is set (L143) | Local |
| Concurrency | `pg_advisory_xact_lock` (L132) + `on conflict (user_id)` (L153) | Local: 8 parallel calls → 1 `granted`, 7 `already_admin`, 1 row |
| No passwords or secrets | Never creates users; no email or password in source (Jest static checks); audit rows store outcome and user id only | Jest + local |
| Account deletion | Role row cascades; audit history survives (no FK) | Local |

Observations (not blockers):
1. `service_role` keeps full rights on `user_roles` (needed by trusted server code). Role changes made directly with the service role are not audited. A future admin role-management RPC should write audit rows, or `user_roles` could get an audit trigger.
2. The bootstrap secret comparison does not cap header length. The platform gateway limits header size, and the cron path uses the capped `verifySharedSecret`.

## 6. Risks and blockers

| # | Item | Type | Resolution |
| --- | --- | --- | --- |
| B1 | Backup / PITR availability not stated in the latest pre-flight | **Open before execution** | Confirm backup/PITR position and take a protected logical backup as required by your operational policy |
| B2 | `postgres` privileges on `auth.users` | Cleared | Latest pre-flight reports required privileges true |
| B3 | Existing notification status constraint | Cleared | Four values confirmed in production; 0006 removes the legacy status check by definition (name-independent) and recreates `notification_logs_status_check` with `processing`. Verified locally for standard and renamed legacy constraints (26/26) |
| B4 | Base schema preconditions | Cleared | Seven tables with RLS and all 25 expected public policies verified; zero partial objects for 0003-0010 |
| B5 | Supabase CLI authentication/link state on this workstation | Unverified | `supabase login` and `supabase link` in your own terminal (an earlier unauthenticated `projects list` hung waiting for login). No CLI remote operation was run for this preparation |
| B7 | `supabase db dump` requires Docker (`DockerRunError`) | Workaround verified | Native `pg_dump` 18.1 from the local PostgreSQL install (section 12.3, step 2); flags verified locally |
| B6 | Default `anon` / `authenticated` table privileges include TRUNCATE on public tables (Supabase default; PostgREST cannot issue TRUNCATE) | Low, pre-existing | Optional future hardening migration; not part of this release |
| R1 | The app currently cannot use product, OCR, AI, notification and profile-settings features against production | Functional gap | Resolved by applying 0003-0009 |
| R2 | Rolling back 0006 is impossible once rows use the expiry-day value (0) | Rollback limit | Roll back only immediately after migration, or roll forward |
| R3 | Rolling back 0003/0005/0006/0008/0009 drops their columns and any data in them | Data loss on rollback | Restore from backup instead once real data exists |

## 7. Backup requirements

1. **Dashboard → Database → Backups.** Record whether daily backups exist, the latest backup time and the PITR window. Supabase offers these depending on plan; PITR is a paid add-on. Do not assume either exists. **Currently Unverified.**
2. **Logical dump (required regardless).** `supabase db dump` requires Docker, so use the native PostgreSQL 18 `pg_dump` (dumps PostgreSQL 17 servers). Exact PowerShell commands: section 12.3, step 2. Store the file encrypted, **outside the repository**. It contains `auth` data such as email addresses: treat it as personal data.
3. **Storage:** 0 files today; migrations never touch Storage objects.
4. **Affected objects:**
   - 6 existing tables altered: `products`, `warranties`, `documents`, `notification_preferences`, `notification_logs`, `profiles`
   - privileges changed on `documents`, `notification_preferences`, `notification_logs`, `device_tokens`, `profiles`
   - 2 triggers added on `profiles` / `notification_preferences`, and 1 on `auth.users`
   - `handle_new_user` replaced
   - 2 new tables

## 8. Exact recommended execution order

**Database migrations**
1. Pre-flight checks (read-only; section 10).
2. Backup verification + logical dump (B1).
3. Record only the already-present 0001 and 0002 versions with `supabase migration repair --remote=$ProjectRef --status applied 20261212000100 20261212000200` **[production change: approval required]**. This does not execute either migration SQL.
4. Inspect migration history and run `supabase db push --remote=$ProjectRef --dry-run --skip-vault`; expected unapplied versions are exactly `20261212000300` through `20261212001000`, then `20261213000100` and `20261213000200`, in order. Stop if any other plan appears.
5. `supabase db push --remote=$ProjectRef --skip-vault` **[production schema change: separate approval required]**
6. Post-checks: rerun pre-flight sections G (counts now non-zero), H, I, K; `supabase migration list --remote=$ProjectRef` shows all ten applied; app smoke test with a disposable account.

**Edge Function configuration and deployment** (after step 6)

7. Function secrets in Dashboard → Edge Functions → Secrets **[approval]**: `WARRANTY_REMINDER_CRON_SECRET`; optional `EXPO_ACCESS_TOKEN`; `WEB_PUSH_VAPID_KEYS_JSON`, `WEB_PUSH_VAPID_SUBJECT`. (OCR and invoice extraction need no secrets since the switch to on-device OCR and the deterministic parser; see `docs/edge-function-secrets-inventory.md`.)
8. Deploy `submit-document-ocr`, `extract-invoice-data`, `delete-account` (JWT verified) and `process-warranty-reminders` (`verify_jwt = false`, cron-secret gate) **[approval]**.

**Infrastructure** (after step 8)

9. Enable `pg_cron` and `pg_net` (Dashboard → Database → Extensions) **[approval]**.
10. Vault secrets `lifeledger_supabase_url`, `lifeledger_publishable_key`, `lifeledger_warranty_cron_secret` **[approval]**.
11. Run `supabase/schedules/warranty-reminders.sql` (every 15 minutes) **[approval]**; verify `cron.job` and `cron.job_run_details`.

**Admin bootstrap** (after step 6; independent of 7-11)

12. The admin signs up and confirms their email.
13. Set `LIFELEDGER_ADMIN_EMAIL`, `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET`, `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED=true`; deploy `bootstrap-admin --no-verify-jwt`; invoke once **[approval]**.
14. Verify the `user_roles` row and the `admin_audit_log` entry.
15. **Immediately:** delete the bootstrap secrets, then `supabase functions delete bootstrap-admin`, then confirm a 404 **[approval]**.

Full commands: `docs/production-runbook.md` steps 6-9.

## 9. Rollback and recovery considerations

- **Failure during push:** the failing file rolls back on its own. Earlier files stay applied and recorded, and later files do not run. Fix the cause, then rerun `db push`, which resumes at the first unapplied version.
- **Rollback after success (no real data yet):**
  - Appendix A reverses 0010→0003, one transaction per migration, in reverse order.
  - **Tested locally:** after upgrade and rollback, the catalog (columns, constraints, indexes, policies, function bodies and ACLs, triggers, table and column grants, bucket) was **identical** to a fresh 0001+0002 database across 813 lines. Existing rows were kept, and re-applying 0003-0010 afterwards succeeded.
  - Then also remove the history rows: `supabase migration repair --remote=$ProjectRef --status reverted <versions>` **[approval]**.
- **Rollback limits:**
  - 0006's reversal re-adds `0 < all(reminder_days)` and stops safely (tested) once any row uses the expiry-day value 0.
  - Reversing 0003/0005/0006/0008/0009 drops those columns and any data in them.
  - Once real users exist, prefer a forward-fix migration, or restore from backup / PITR.
- **Recovery from backup:** restoring PITR or a daily backup replaces the whole database (including Auth), so writes after the restore point are lost. The logical dump is the fallback if no platform backup is available.

## 10. Commands that are safe to run

Local only (no production connection):
```sh
npx jest
npx tsc --noEmit
npx expo lint
npx jest lib/supabase/__tests__/migrations.test.ts lib/security lib/admin
```

Read-only against production (you run these; they change nothing; `$ProjectRef = 'yzgumypotgpvgfmhonsd'`):
- Dashboard SQL Editor: `supabase/snippets/preflight-readonly-checks.sql` (SELECT statements only).
- `supabase login`, `supabase link --project-ref yzgumypotgpvgfmhonsd` (links the local folder; no remote change).
- `supabase migration list --remote=$ProjectRef`
- `supabase db push --remote=$ProjectRef --dry-run --skip-vault` (prints the plan; applies nothing)
- Native `pg_dump` (section 12.3, step 2; reads; writes a local file only. Store it securely.)
- `supabase functions list --remote=$ProjectRef`, `supabase secrets list --remote=$ProjectRef` (names and digests only)

## 11. Commands that require explicit approval

| Command / action | Effect |
| --- | --- |
| `supabase migration repair --remote=$ProjectRef --status applied 20261212000100 20261212000200` | Creates the history table and records 2 versions |
| `supabase db push --remote=$ProjectRef --skip-vault` | Applies 0003-0010 |
| Appendix A SQL, `supabase migration repair --status reverted …` | Rollback |
| Dashboard secrets / `supabase secrets set` | Adds server-side secrets |
| `supabase functions deploy …` / `supabase functions delete …` | Deploys or removes functions |
| Enabling `pg_cron`, `pg_net` | Installs extensions |
| `select vault.create_secret(…)` | Creates Vault secrets |
| `supabase/schedules/warranty-reminders.sql` | Creates the cron job |
| Bootstrap invocation (`POST /functions/v1/bootstrap-admin`) | Grants the admin role |
| `supabase config push`, Auth setting changes | **Not part of this plan; do not run** |

## 12. Final migration preparation (2026-12-13)

No production command was executed for this section. Every result below comes from local disposable PostgreSQL databases or from reading files.

### 12.1 Verification results

| # | Check | Result | Status |
| --- | --- | --- | --- |
| 1 | 0003-0010 re-read | Contents match sections 3 and 5 | Verified (files) |
| 2 | 0006 replaces the legacy status check, including its name | A DO block removes every `notification_logs` check whose definition matches the word `status`; the `ALTER TABLE` then recreates `notification_logs_status_check`. Tested on a standard and on a **renamed** legacy constraint: exactly one status check remains in both. The previous 0006 left a renamed check in place without raising any error | Verified (local); **0006 changed** |
| 3 | `processing` accepted | `scheduled`, `processing`, `sent`, `failed`, `cancelled` insert; `scheduled → processing` update succeeds; `bogus` rejected (`23514`); `reminder_type` check untouched | Verified (local) |
| 4 | Reminder-day rules | Accepted: `{0}`, `{365}`, `{30,15,7,1,0}`, 10 values. Rejected (`23514`): `{366}`, `{-1}`, `{}`, 11 values, `{30,NULL}`. Follow-up: NULL/1/365 accepted; 0/366 rejected. One `reminder_days` check remains; new default `{30,15,7,1,0}` | Verified (local) |
| 5 | Dependency order | CLI applies strictly by version (rehearsal output). 007 fails without 006; 005's dependency on 003/004 is run-time only. Version order satisfies both | Verified (local) |
| 6 | 0001/0002 recorded without re-running | `migration repair --status applied` created `supabase_migrations.schema_migrations`, recorded both versions, and left public relations, policies, functions and triggers unchanged (29/29/39/7 before and after) | Verified (local, CLI 3.6.0) |
| 7 | Dry run after repair | Listed exactly `20261212000300` … `20261212001000`, no seeds, no roles; nothing changed | Verified (local, CLI 3.6.0) |
| 8 | Push and atomicity | Push applied all 8 in order; all 10 versions recorded; a second dry run reported `upToDate: true`. With a planted conflict, 0006 rolled back completely and 0007+ did not run | Verified (local, CLI 3.6.0) |
| 9 | Post-push security | 39/39 admin-role checks and 26/26 status/reminder checks pass on the CLI-applied schema | Verified (local) |
| 10 | No production command executed | Only local databases (`--remote=postgresql://…@localhost:54329/…`) and file reads were used | Verified |
| 11 | Environment files | `.env` remains the only environment file; none created or changed | Verified |
| 12 | Automated tests | Jest 283/283 (27 suites; +3 new 0006 guards), TypeScript 0 errors, Expo lint clean | Verified (local) |

### 12.2 Unresolved blockers

| # | Blocker | Needed before |
| --- | --- | --- |
| B1 | Backup / PITR position not yet recorded; logical dump not yet taken | Step 4 (repair) |
| B5 | CLI not yet logged in / linked on this workstation | Step 1 |
| — | Nothing else is open for migrations 0003-0010. Edge Functions, secrets, extensions, Vault, cron and the admin bootstrap are separate, later approvals (section 8, steps 7-15) | — |

### 12.3 Exact PowerShell commands

Run in your own PowerShell window, one line at a time, from the repository root. After each native command, check `$LASTEXITCODE` is `0` and read the CLI's `Target:` line before answering any confirmation prompt. Do not add `--yes`.

**Step 1 – setup and inspection (read-only; no production change)**

```powershell
Set-Location 'C:\Users\kbhav\LifeLedger'
$ProjectRef = 'yzgumypotgpvgfmhonsd'
supabase --version                                              # expect 3.6.0
supabase login                                                  # interactive; token stays in the CLI's store
supabase link --project-ref $ProjectRef                         # links this folder; no remote change
supabase migration list --remote=$ProjectRef                    # expect 10 local versions, remote column empty
supabase db push --remote=$ProjectRef --dry-run --skip-vault    # expect all 10 listed: shows why repair is needed. Do NOT push.
```

**Step 2 – logical backup (read-only on production; writes a local file)**

Copy the *Session pooler* host from Dashboard → Connect. `pg_dump` prompts for the database password.

```powershell
$PgBin      = 'C:\Program Files\PostgreSQL\18\bin'
$PoolerHost = '<session-pooler-host-from-dashboard>'           # e.g. aws-…-ap-southeast-2.pooler.supabase.com
$PoolerUser = "postgres.$ProjectRef"
$BackupDir  = Join-Path $env:USERPROFILE 'LifeLedger-backups\20261213'   # outside the repository
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$env:PGSSLMODE = 'require'
& "$PgBin\pg_dump.exe" --host $PoolerHost --port 5432 --username $PoolerUser --dbname postgres --password `
    --schema=public --schema=auth --schema=storage --format=custom --file "$BackupDir\lifeledger-pre-0003.dump"
& "$PgBin\pg_restore.exe" --list "$BackupDir\lifeledger-pre-0003.dump" | Select-Object -First 20   # inspect: the file is readable
Remove-Item Env:\PGSSLMODE
```

If `pg_dump` reports a permission error for an `auth` or `storage` object, rerun with `--schema=public` only and rely on the Dashboard backup (B1) for those schemas. Record which was used.

**Step 3 – record the Dashboard backup / PITR position (read-only).** Dashboard → Database → Backups: latest backup time and PITR window.

**Step 4 – PRODUCTION CHANGE (approval A1): record history for 0001 and 0002 only**

```powershell
supabase migration repair --remote=$ProjectRef --status applied 20261212000100 20261212000200
```

Effect: creates `supabase_migrations.schema_migrations` and inserts 2 rows. Does not run any migration SQL.

**Step 5 – inspection (read-only)**

```powershell
supabase migration list --remote=$ProjectRef                    # expect 0001, 0002 on both sides; 0003-0010 local only
supabase db push --remote=$ProjectRef --dry-run --skip-vault    # expect EXACTLY 20261212000300 … 20261212001000, then 20261213000100 and 20261213000200, in order; no seeds, no roles
```

Stop if the dry run lists anything else.

**Step 6 – PRODUCTION CHANGE (approval A2): apply 0003-0010**

```powershell
supabase db push --remote=$ProjectRef --skip-vault
```

Effect: applies 8 migrations, each in its own transaction with its history row. A failure stops at that file with nothing partial left behind.

**Step 7 – post-migration inspection (read-only)**

```powershell
supabase migration list --remote=$ProjectRef                    # expect all 10 on both sides
supabase db push --remote=$ProjectRef --dry-run --skip-vault    # expect "up to date"
```

Then in the SQL Editor (read-only): rerun `supabase/snippets/preflight-readonly-checks.sql` sections G, H, I and K, and:

```sql
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.notification_logs'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mstatus\M';
-- expect exactly 1 row: notification_logs_status_check ... 'processing' ...
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.notification_preferences'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%reminder_days%';
-- expect exactly 1 row: notification_preferences_reminder_days_valid (0 <= all, 365 >= all)
select count(*) as admins from public.user_roles where role = 'admin';   -- expect 0 (bootstrap not run)
```

### 12.4 Classification

| Operation | Classification |
| --- | --- |
| Steps 1, 2, 3, 5, 7 | Inspection only (read-only on production; step 2 writes a local file) |
| Step 4 `migration repair` | **Modifies production metadata**: approval A1 |
| Step 6 `db push` | **Modifies production schema**: approval A2 |
| Edge Functions, secrets, `pg_cron`/`pg_net`, Vault, cron, admin bootstrap | Not part of this approval; later, separate approvals (section 8) |


## Appendix A: tested rollback SQL (requires approval; run only from a verified backup position)

Reverses 0010 → 0003. Each block is its own transaction. Run only the blocks for migrations that were applied, in this order.

```sql
-- ===== Reverse 0010 (admin roles) =====
begin;
drop table if exists public.admin_audit_log;
drop table if exists public.user_roles;
drop function if exists public.bootstrap_admin(text);
drop function if exists public.get_my_role();
drop function if exists public.is_admin();
drop function if exists public.prevent_admin_audit_log_change();
commit;

-- ===== Reverse 0009 (profile settings) =====
begin;
drop trigger if exists on_auth_user_email_updated on auth.users;
drop function if exists public.sync_profile_email();
drop function if exists public.get_my_storage_usage();
drop trigger if exists profiles_validate_fields on public.profiles;
drop function if exists public.validate_profile_fields();
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.email,
    new.raw_user_meta_data ->> 'avatar_url'
  );
  insert into public.notification_preferences (user_id) values (new.id);
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
alter table public.profiles drop column if exists preferred_currency, drop column if exists date_format;
grant insert, update, delete on public.profiles to anon, authenticated;
commit;

-- ===== Reverse 0008 (timezone) =====
begin;
drop trigger if exists notification_preferences_validate_timezone on public.notification_preferences;
drop function if exists public.validate_notification_timezone();
alter table public.notification_preferences drop column if exists timezone;
commit;

-- ===== Reverse 0007 (lock notification client access) =====
begin;
alter table public.notification_logs drop column if exists provider_receipt_results;
drop function if exists public.remove_device_token(text);
grant all on public.device_tokens to anon, authenticated;
grant update on public.notification_preferences to authenticated;
commit;

-- ===== Reverse 0006 (notification delivery) =====
begin;
drop function if exists public.register_device_token(text, text);
drop policy if exists notification_logs_update_read_own on public.notification_logs;
grant update on public.notification_logs to authenticated;
drop index if exists public.warranties_expiry_reminders_idx;
drop index if exists public.notification_logs_reminder_dedupe_idx;
drop index if exists public.notification_logs_retry_idx;
drop index if exists public.notification_logs_receipts_idx;
alter table public.notification_logs
  drop constraint if exists notification_logs_attempts_nonnegative,
  drop constraint if exists notification_logs_last_error_size,
  drop constraint if exists notification_logs_provider_receipts_valid,
  drop constraint if exists notification_logs_receipt_attempts_nonnegative,
  drop constraint if exists notification_logs_status_check,
  add constraint notification_logs_status_check check (status in ('scheduled', 'sent', 'failed', 'cancelled')),
  drop column if exists reminder_key, drop column if exists warranty_expiry_date, drop column if exists title,
  drop column if exists body, drop column if exists channels, drop column if exists read_at, drop column if exists attempts,
  drop column if exists processing_started_at, drop column if exists next_attempt_at, drop column if exists last_error,
  drop column if exists provider_receipts, drop column if exists receipt_check_at, drop column if exists receipt_check_attempts;
alter table public.notification_preferences
  drop constraint if exists notification_preferences_reminder_days_valid,
  drop constraint if exists notification_preferences_expired_follow_up_valid,
  drop constraint if exists notification_preferences_channels_valid,
  drop column if exists warranty_reminders_enabled, drop column if exists expired_follow_up_days, drop column if exists notification_channels,
  alter column reminder_days set default array[30, 7, 1]::integer[],
  add constraint notification_preferences_reminder_days_check check (cardinality(reminder_days) between 1 and 10),
  add constraint notification_preferences_reminder_days_check1 check (array_position(reminder_days, null) is null),
  add constraint notification_preferences_reminder_days_check2 check (0 < all(reminder_days));
commit;

-- ===== Reverse 0005 (AI extraction) =====
begin;
drop function if exists public.confirm_document_ai_extraction(uuid, uuid, jsonb);
alter table public.documents
  drop column if exists ai_extraction_status, drop column if exists ai_extraction_data, drop column if exists ai_extraction_error,
  drop column if exists ai_extraction_started_at, drop column if exists ai_extraction_completed_at, drop column if exists ai_extraction_confirmed_at;
commit;

-- ===== Reverse 0004 (OCR results) =====
begin;
alter table public.documents
  drop column if exists extracted_text, drop column if exists extraction_error,
  drop column if exists extraction_started_at, drop column if exists extraction_completed_at;
grant insert, update on public.documents to authenticated;
commit;

-- ===== Reverse 0003 (product / warranty details) =====
begin;
drop index if exists public.products_user_category_idx;
drop index if exists public.products_user_purchase_date_idx;
alter table public.products
  drop column if exists serial_number, drop column if exists category, drop column if exists purchase_date,
  drop column if exists purchase_price, drop column if exists merchant_name, drop column if exists description,
  drop column if exists product_image_path;
alter table public.warranties
  drop column if exists provider_name, drop column if exists warranty_type, drop column if exists duration_unit,
  drop column if exists terms, drop column if exists notes;
commit;
```
