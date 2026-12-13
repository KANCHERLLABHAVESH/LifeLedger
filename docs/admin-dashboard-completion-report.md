# Web Admin Dashboard: Completion Report

Date: 2026-12-13 · Project ref: `yzgumypotgpvgfmhonsd` (Supabase Cloud)

**Status.** The dashboard is implemented and verified locally:
- unit and static tests pass
- typecheck, lint and web export pass
- the new migration was applied to a disposable local PostgreSQL 18 database and passed 45 behaviour checks

Not done, as instructed: no migration on Supabase, no deployment, no admin bootstrapped, no secret created, no setting changed. Because no admin account exists yet, **no one has signed in to the dashboard with real data**. That is the first item in section 10.

---

## 1. What already existed and was reused

| Item | Use |
| --- | --- |
| `public.user_roles`, `public.is_admin()`, `public.get_my_role()` (migration `20261212001000`) | The only source of the admin role. `is_admin()` is called by the new `assert_admin()`; `get_my_role()` is called by the client gate |
| `public.admin_audit_log` (append-only; triggers block update, delete and truncate; RLS select for admins only; no client insert) | Unchanged protections. Its two CHECK constraints are widened to allow the new actions |
| `bootstrap-admin` Edge Function / `bootstrap_admin()` | Unchanged. Still the only way to grant `admin`. Its 39 local SQL tests still pass |
| `lib/supabase/services/roles.ts` (`getMyRole`, fails closed to `user`) | Used by the gate and the Settings shortcut |
| Design system (`src/components/ui.tsx`, `lib/ui/tokens.ts`, emerald sidebar palette) | All admin UI is built from it; theme tests apply to the new files |

No Edge Function was needed. Aggregates are computed by `SECURITY DEFINER` SQL functions, so the browser never holds elevated credentials.

## 2. Architecture

```
Browser (Expo Web, signed-in session)
  /admin/*  ── src/app/admin/_layout.tsx  (AdminGate: web only; renders the console only if get_my_role() = 'admin')
     │          └─ AdminShell (own sidebar / compact top bar) ─ pages
     │
     └─ lib/supabase/services/admin.ts  ── supabase.rpc('admin_*')  (user's JWT, publishable key)
                                              │
Postgres (migration 20261213000200)           ▼
  admin_* SECURITY DEFINER, search_path ''  → perform public.assert_admin()  → raises 42501 unless is_admin()
                                            → aggregates from auth.users, profiles, documents, products,
                                              warranties, notification_logs, device_tokens, storage.objects
                                            → writes admin_audit_log for user views and searches
```

- Routes live in `src/app/admin/` and are registered inside the **signed-in** `Stack.Protected` guard in `src/app/_layout.tsx`.
- They are not part of the `(app)` group, the user navigation model or the user app shell.
- On Android and iOS, `/admin` shows a "web-only" message and loads nothing.
- Admins reach the console from a web-only notice in Settings (shown only when the server reports `admin`) or by going to `/admin` directly.

## 3. Pages and features

| Page | Route | Content (all from live queries; nothing hardcoded) |
| --- | --- | --- |
| Overview | `/admin` | Users (total, today, 7 and 30 days), documents, products, active, expiring and expired warranties, storage bytes and files, OCR status. Charts: daily registrations and daily uploads (30 days); distributions of warranty status and OCR status |
| Users | `/admin/users` | View-only directory: name, email, registered, last sign-in, status (active / unconfirmed / suspended / deleted), admin badge, document and warranty counts. Debounced search on email, name or exact user id; 25 per page |
| User details | `/admin/users/[id]` | Profile, sign-in methods, preferences, device count, document, product and warranty counts, warranty-state breakdown, storage used. Opening it is audited. No documents or files |
| Documents & storage | `/admin/documents` | Totals, storage, users with files, average file size; uploads chart (7, 30 or 90 days); categories; file types; 15 most recent uploads (time, category, file type, OCR and extraction state only) |
| OCR monitoring | `/admin/ocr` | Success, failure and pending counts; average OCR time; invoice-extraction states; 7-day counts; warning for jobs processing over 30 minutes; 20 recent failures (time, stage, short document id, first 200 characters of the system error) |
| Warranties | `/admin/warranties` | State totals; warranties added per month and expiring per month (12 months); expiry buckets (0–7, 8–30, 31–90, 91–365, over a year); warranty types |
| System activity | `/admin/activity` | Reminders sent and failed (7 days), pending push retries, unread; reminder status and push devices by platform; feed of the 30 latest events (registrations, uploads, warranties, OCR, extraction and reminder failures, admin actions) with no identities; 10 recent reminder delivery errors (already redacted by the reminder function) |
| Audit log | `/admin/audit` | Time, administrator (email and short id), action, outcome, target (email and short id), details. Search by email or id; filters for action, outcome and UTC date range; 50 per page |

Every page has:
- a loading skeleton
- an error state with retry
- an "Access denied" state when the server returns 42501
- an empty state where relevant
- a Refresh button; data stays visible during a refresh, and a failed refresh shows a notice

Layout:
- A 256 px emerald sidebar at 1024 px wide and above.
- Below that, a compact emerald top bar with horizontally scrolling section tabs.
- Tables switch to stacked rows below 900 px. Two-column chart layouts collapse below 1200 px.

Charts follow the dataviz guidance:
- One series and one hue (the theme primary).
- 2 px gaps and 4 px rounded tops anchored to the baseline.
- A recessive axis with a "nice" maximum.
- A hover, focus or press readout.
- A **Table** toggle on every chart.
- Distribution rows always print the name, count and percentage, so colour is never the only cue. Status colours are used only for real states.

## 4. Database dependencies

- Requires all earlier migrations. `20261213000100` (push tracking) is needed because the activity page reads `push_retry_at`.
- Reads `auth.users` (id, email, created_at, last_sign_in_at, email_confirmed_at, banned_until, deleted_at, `raw_app_meta_data->providers`) through definer functions. Production pre-flight already confirmed `postgres` privileges on `auth.users`.
- Reads `storage.objects` (bucket `lifeledger-documents`, `metadata->>size`) the same way the existing `get_my_storage_usage()` does.

## 5. New migration: `20261213000200_add_admin_analytics.sql`

Additive and re-run safe (verified by applying it twice locally).

**Audit log**
- `action` now also allows `admin_view_user` and `admin_search_users`.
- `outcome` now also allows `viewed`, `not_found` and `searched`.
- The old checks are dropped by definition, not by name. Existing rows remain valid.
- New index on `(action, occurred_at desc)`.

**Private helpers** (no client execute):
- `assert_admin()`
- `admin_like_pattern(text)`, which escapes `%`, `_` and `\` and caps input at 100 characters
- `admin_warranty_state(text, date)`, which mirrors `lib/warranties/logic.ts`
- `admin_account_status(...)`

**Admin APIs** (execute granted to `authenticated` only):
- `admin_get_overview()`
- `admin_list_users(search, limit ≤ 100, offset)`
- `admin_get_user(uuid)`
- `admin_get_document_analytics(days 7–365)`
- `admin_get_ocr_analytics()`
- `admin_get_warranty_analytics()`
- `admin_get_system_activity()`
- `admin_list_audit_log(action, outcome, search, from, to, limit ≤ 200, offset)`

**Effect on approval A2:** the `db push --dry-run` must now list `20261212000300` … `20261212001000`, then `20261213000100` and **`20261213000200`**, and nothing else. `docs/production-runbook.md` and `docs/production-migration-readiness.md` are updated, including the rollback note.

## 6. Security model

1. **The server is the boundary.**
   - Every admin API is `SECURITY DEFINER` with `search_path = ''`.
   - Its first statement is `perform public.assert_admin()`. That raises `42501` when there is no session or when `is_admin()` is false for `auth.uid()`.
   - A static test enforces the "first statement" rule.
2. **No client-supplied role or identity.**
   - The role comes only from `user_roles`, which clients cannot write.
   - The service never sends a caller id or role; a test checks this.
   - The client gate (`getMyRole`) only decides what to render, and it fails closed.
3. **Ordinary users are rejected.** Verified locally with `anon`, with a signed-in non-admin (every API returns 42501), and with no session.
4. **Least data.**
   - Pages receive aggregates and a user directory. Nothing returns document titles, extracted or invoice text, AI data, storage paths, signed URLs, device tokens, passwords, auth tokens, phone numbers or raw user metadata.
   - Enforced by a static test on the SQL and by local checks that seeded "SECRET" values never appear in any result.
   - Storage is accessed only as sizes.
5. **Auditing.**
   - Viewing a user's details is recorded as `admin_view_user`, `viewed` or `not_found`, with the actor and target.
   - Searching users is recorded as `admin_search_users`, `searched`, storing only the query length: the search text is often an email address.
   - Rows are written only by these fixed-purpose functions. Clients still cannot insert, update or delete audit rows. The existing triggers block changes even by the table owner (verified locally).
   - Denied calls are not written to the audit log, because the transaction rolls back. They appear as 403/42501 in the Supabase API logs.
6. **No service-role key in the browser.** The client uses the existing publishable-key client and the user's session. A test scans `src/` and `lib/` for service-key references. The `sb_secret_` string in the web bundle is supabase-js's own key-prefix check, not a key.
7. **Separate from the user app.** Admin routes are not in `lib/navigation/model.ts` or the user shell (tested). They are native-blocked. User management is view-only, with no block, deactivate or delete (tested).

## 7. Files

| New | Modified |
| --- | --- |
| `supabase/migrations/20261213000200_add_admin_analytics.sql` | `src/app/_layout.tsx` (register `admin` inside the signed-in guard) |
| `lib/admin/model.ts` | `src/app/(app)/settings.tsx` (web-only admin shortcut) |
| `lib/supabase/services/admin.ts` | `lib/supabase/database.types.ts` (admin RPC signatures) |
| `src/app/admin/_layout.tsx`, `index.tsx`, `users/index.tsx`, `users/[id].tsx`, `documents.tsx`, `ocr.tsx`, `warranties.tsx`, `activity.tsx`, `audit.tsx` | `lib/supabase/__tests__/migrations.test.ts` (twelve migrations) |
| `src/components/admin/admin-shell.tsx`, `admin-ui.tsx`, `admin-entry.tsx` | `lib/platform/__tests__/screen-layout.test.ts` (recognises `AdminPage`) |
| `lib/admin/__tests__/model.test.ts`, `lib/admin/__tests__/admin-security.test.ts`, `lib/supabase/services/__tests__/admin.test.ts` | `docs/production-runbook.md`, `docs/production-migration-readiness.md` |
| `docs/admin-dashboard-completion-report.md` | |

Not touched: authentication, Google sign-in, OCR functions, documents, warranties, notifications, the storage bucket, environment files, the `bootstrap-admin` function, and Git history.

## 8. Test results (2026-12-13, this workstation)

| Check | Result |
| --- | --- |
| `npm test` | **35 suites, 465 tests passed** (was 32 / 407; the new tests cover route protection, non-admin rejection, analytics parsing, search and pagination, loading, error and refresh states, audit access, responsive components and migration security) |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0, no warnings |
| `npm run export:web` | Exit 0; `dist/admin/{index,users,documents,ocr,warranties,activity,audit}` exported |
| Local PostgreSQL 18 (Supabase stubs, fake users) | All 12 migrations apply in order on a fresh database; `20261213000200` re-applies cleanly. **45/45** admin checks pass: authorization for anon, non-admin and no session; values; pagination; wildcard escaping; auditing; privacy; filters; append-only. The earlier bootstrap suite passes **39/39** on the new schema |

**Not tested:** running against Supabase Cloud, a signed-in admin session in a browser, visual review of the pages with real data, or performance on large tables.

## 9. Deployment requirements

1. Approval A1 (repair 0001/0002), as before.
2. Approval A2, now including `20261213000200`. Run the dry run first; it must end with `20261213000100`, `20261213000200`.
3. Bootstrap the first admin through the existing `bootstrap-admin` process (runbook step 9), with its own approval.
4. Deploy the web build to the HTTPS host as usual. No new Edge Function, secret or environment variable is needed.

## 10. Remaining manual testing (after steps 1–3)

1. Sign in on the web as the admin and open `/admin`. All seven sections load; check the totals against the Supabase dashboard.
2. Sign in as a normal user and open `/admin`: "Access denied" appears and no admin request succeeds (check the network tab for 403 responses).
3. Open `/admin` on Android or iOS: the "web-only" message appears.
4. Users: search by part of an email, then page through results. Open a user and confirm the Audit log shows "Searched users" and "Viewed user" with your identity.
5. Audit log: test the filters and date range. In the SQL editor, `update` and `delete` on `admin_audit_log` must fail.
6. Resize from desktop to tablet width: the sidebar becomes the top bar and tables stack. Check light and dark themes. Use the chart Table toggles and keyboard focus.
7. With a larger data set, check response times. The user directory counts documents and warranties per listed user; add indexes only if needed.

## 11. Known limits

- "Today" and daily buckets use UTC.
- Storage figures cover the whole `lifeledger-documents` bucket, including product images and avatars.
- OCR "failed in last 7 days" uses the document's `updated_at`, because there is no separate failure timestamp.
- There is no cron-job health view. The admin functions do not query pg_cron's tables (they may not exist where the schedule isn't installed), so the dashboard does not claim to show them. Use SQL Section 4 of `supabase/schedules/warranty-reminders.sql`.
- Denied access attempts are not in `admin_audit_log` (see section 6.5).
