# bootstrap-admin

Grants the `admin` role to **one existing, email-confirmed account** named by server configuration.
It never creates users, passwords or sessions, and it is safe to run more than once
(`granted` the first time, `already_admin` afterwards). Logic: `lib/admin/bootstrap.ts`;
database side: `public.bootstrap_admin()` in `supabase/migrations/20261212001000_add_admin_roles.sql`.

> Status: **not deployed**. Requires the migration above, which is **not applied** to Supabase Cloud.
> Running it against production requires explicit approval.

## Server-side configuration (Edge Function secrets, never `.env`, never the app)

| Secret | Purpose |
| --- | --- |
| `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED` | Must be exactly `true`; otherwise the function answers `404`. Keep unset except during the approved run. |
| `LIFELEDGER_ADMIN_BOOTSTRAP_SECRET` | At least 32 random characters. The caller sends it in the `x-lifeledger-bootstrap-secret` header. |
| `LIFELEDGER_ADMIN_EMAIL` | The admin's email address. The account must already exist and have confirmed its email. |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase automatically.

## One-time procedure (after approval)

1. The admin signs up in the app and confirms their email.
2. Apply migration `20261212001000_add_admin_roles.sql` (approved migration process).
3. Set the three secrets in the Supabase dashboard (Edge Functions → Secrets). Generate the secret
   locally, e.g. `openssl rand -base64 48`, and do not paste it into chats, tickets or source files.
4. Deploy for the bootstrap window only:
   `supabase functions deploy bootstrap-admin --remote=<ref> --use-api --no-verify-jwt` (Supabase CLI 3.6 syntax).
   The function has its own gates (disabled → 404; ≥ 32-char secret, constant-time compare), so no
   service-role key ever has to be sent from a terminal. It is not listed in `config.jsonc`, so a
   plain deploy keeps the platform default (JWT verified).
5. Invoke once with `POST` and the `x-lifeledger-bootstrap-secret` header, reading the secret from a
   prompt so it never enters shell history (see `docs/production-runbook.md` step 9).
6. Expected responses: `200 granted`, `200 already_admin`, `409 missing_user` (sign up first),
   `409 email_unconfirmed`, `401` (wrong secret), `404` (disabled).
7. **Unset `LIFELEDGER_ADMIN_BOOTSTRAP_ENABLED`**, delete the secret, and delete the function
   (`supabase functions delete bootstrap-admin --remote=<ref>`). Confirm the endpoint then returns 404.
8. Verify: `select outcome, occurred_at from public.admin_audit_log order by occurred_at desc;`

## Guarantees

- The email is read only from server config; the request body is ignored.
- Clients cannot call `bootstrap_admin()` (execute granted to `service_role` only) and cannot write
  `user_roles` or `admin_audit_log` (no insert/update/delete grants).
- Concurrent runs are serialised with a transaction advisory lock.
- Each attempt is recorded in the append-only `admin_audit_log` with the outcome and target user id only.
