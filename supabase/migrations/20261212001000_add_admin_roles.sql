-- Admin role system and one-time admin bootstrap.
--
-- Security model
-- * Roles live in public.user_roles, never in profiles or user metadata, so no client-editable field
--   can grant privileges. A user with no row has the effective role 'user'.
-- * Clients (anon / authenticated) have NO insert, update or delete privilege on user_roles or
--   admin_audit_log. Signed-in users may read only their own role row; admins may read all rows.
-- * public.bootstrap_admin() is the only path that grants 'admin'. It is security definer and
--   executable only by service_role, i.e. trusted server code (the bootstrap-admin Edge Function).
-- * Every bootstrap attempt is written to the append-only admin_audit_log. The log never stores the
--   email address, tokens or secrets: only the outcome and the target user's id.
--
-- This migration is written to be safe to re-run (if not exists / create or replace / drop ... if exists).

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'user' check (role in ('admin', 'user')),
  granted_at timestamptz not null default now(),
  granted_by text not null default 'system' check (granted_by in ('system', 'bootstrap', 'admin'))
);

alter table public.user_roles enable row level security;

-- Supabase grants API roles full table privileges by default; remove them explicitly.
revoke all on public.user_roles from public, anon, authenticated;
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor text not null check (actor in ('bootstrap', 'admin', 'system')),
  actor_user_id uuid,
  action text not null check (action in ('admin_bootstrap')),
  outcome text not null check (outcome in ('granted', 'already_admin', 'missing_user', 'email_unconfirmed', 'invalid_email')),
  -- Intentionally no foreign key: audit history must survive account deletion.
  target_user_id uuid,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 4096)
);

create index if not exists admin_audit_log_occurred_at_idx on public.admin_audit_log (occurred_at desc);

alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from public, anon, authenticated;
grant select on public.admin_audit_log to authenticated;
grant select, insert on public.admin_audit_log to service_role;
revoke update, delete, truncate on public.admin_audit_log from service_role;

-- Append-only, even for privileged roles that still hold UPDATE/DELETE through ownership.
create or replace function public.prevent_admin_audit_log_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'admin_audit_log is append-only';
end;
$$;

drop trigger if exists admin_audit_log_append_only on public.admin_audit_log;
create trigger admin_audit_log_append_only
  before update or delete on public.admin_audit_log
  for each row execute function public.prevent_admin_audit_log_change();

drop trigger if exists admin_audit_log_no_truncate on public.admin_audit_log;
create trigger admin_audit_log_no_truncate
  before truncate on public.admin_audit_log
  for each statement execute function public.prevent_admin_audit_log_change();

-- Role checks. Security definer so they read user_roles without depending on the caller's RLS view;
-- they only ever answer for auth.uid(), never for an arbitrary user id.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.get_my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select role from public.user_roles where user_id = (select auth.uid())),
    'user'
  );
$$;

revoke all on function public.is_admin() from public, anon;
revoke all on function public.get_my_role() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.get_my_role() to authenticated, service_role;
revoke all on function public.prevent_admin_audit_log_change() from public, anon, authenticated;

drop policy if exists "user_roles_select_own_or_admin" on public.user_roles;
create policy "user_roles_select_own_or_admin" on public.user_roles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "admin_audit_log_select_admin" on public.admin_audit_log;
create policy "admin_audit_log_select_admin" on public.admin_audit_log
  for select to authenticated
  using ((select public.is_admin()));

-- One-time, idempotent admin bootstrap. Never creates users, passwords or sessions.
-- Returns {"status": granted | already_admin | missing_user | email_unconfirmed | invalid_email}.
create or replace function public.bootstrap_admin(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user_id uuid;
  v_confirmed timestamptz;
  v_matches integer;
  v_existing text;
  v_outcome text;
begin
  -- Serialise concurrent runs so two calls cannot both observe "not admin yet".
  perform pg_advisory_xact_lock(hashtextextended('lifeledger.bootstrap_admin', 0));

  if length(v_email) > 320 or v_email !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' then
    v_outcome := 'invalid_email';
  else
    select count(*) into v_matches from auth.users where lower(email) = v_email;
    if v_matches <> 1 then
      -- 0 = not registered; >1 should not happen (emails are unique) and is treated as unsafe.
      v_outcome := 'missing_user';
    else
      select id, email_confirmed_at into v_user_id, v_confirmed from auth.users where lower(email) = v_email;
      if v_confirmed is null then
        -- Never promote an account whose ownership of the mailbox is unproven.
        v_outcome := 'email_unconfirmed';
      else
        select role into v_existing from public.user_roles where user_id = v_user_id for update;
        if v_existing = 'admin' then
          v_outcome := 'already_admin';
        else
          insert into public.user_roles (user_id, role, granted_at, granted_by)
          values (v_user_id, 'admin', now(), 'bootstrap')
          on conflict (user_id) do update
            set role = 'admin', granted_at = now(), granted_by = 'bootstrap'
            where public.user_roles.role <> 'admin';
          v_outcome := 'granted';
        end if;
      end if;
    end if;
  end if;

  insert into public.admin_audit_log (actor, action, outcome, target_user_id)
  values ('bootstrap', 'admin_bootstrap', v_outcome,
          case when v_outcome in ('granted', 'already_admin', 'email_unconfirmed') then v_user_id end);

  return jsonb_build_object('status', v_outcome);
end;
$$;

revoke all on function public.bootstrap_admin(text) from public, anon, authenticated;
grant execute on function public.bootstrap_admin(text) to service_role;
