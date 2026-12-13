-- Additive notification delivery and history support. Existing scheduled rows remain intact.
alter table public.notification_preferences
  add column warranty_reminders_enabled boolean not null default true,
  add column expired_follow_up_days integer,
  add column notification_channels text[] not null default array['in_app']::text[];

-- Replace the original reminder_days checks so expiry-day (0) is supported.
do $$
declare constraint_row record;
begin
  for constraint_row in
    select conname from pg_constraint
    where conrelid = 'public.notification_preferences'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%reminder_days%'
  loop
    execute format('alter table public.notification_preferences drop constraint %I', constraint_row.conname);
  end loop;
end $$;

alter table public.notification_preferences
  alter column reminder_days set default array[30, 15, 7, 1, 0]::integer[],
  add constraint notification_preferences_reminder_days_valid
    check (cardinality(reminder_days) between 1 and 10 and array_position(reminder_days, null) is null and 0 <= all(reminder_days) and 365 >= all(reminder_days)),
  add constraint notification_preferences_expired_follow_up_valid
    check (expired_follow_up_days is null or expired_follow_up_days between 1 and 365),
  add constraint notification_preferences_channels_valid
    check (cardinality(notification_channels) between 1 and 3
      and array_position(notification_channels, null) is null
      and notification_channels <@ array['in_app', 'native_push', 'web_push']::text[]);


alter table public.notification_logs
  add column reminder_key text,
  add column warranty_expiry_date date,
  add column title text,
  add column body text,
  add column channels text[] not null default array['in_app']::text[],
  add column read_at timestamptz,
  add column attempts integer not null default 0,
  add column processing_started_at timestamptz,
  add column next_attempt_at timestamptz,
  add column last_error text,
  add column provider_receipts jsonb not null default '[]'::jsonb,
  add column receipt_check_at timestamptz,
  add column receipt_check_attempts integer not null default 0;

-- Replace the original status check (scheduled/sent/failed/cancelled) whatever it is named, so the
-- new 'processing' state can never be blocked by a differently named legacy constraint.
-- Matches only check constraints on the status column (word match; reminder_type is unaffected).
do $$
declare constraint_row record;
begin
  for constraint_row in
    select conname from pg_constraint
    where conrelid = 'public.notification_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ~ '\mstatus\M'
  loop
    execute format('alter table public.notification_logs drop constraint %I', constraint_row.conname);
  end loop;
end $$;

alter table public.notification_logs
  drop constraint if exists notification_logs_status_check,
  add constraint notification_logs_status_check check (status in ('scheduled', 'processing', 'sent', 'failed', 'cancelled')),
  add constraint notification_logs_attempts_nonnegative check (attempts >= 0),
  add constraint notification_logs_last_error_size check (last_error is null or length(last_error) <= 1000),
  add constraint notification_logs_provider_receipts_valid check (jsonb_typeof(provider_receipts) = 'array' and pg_column_size(provider_receipts) <= 65536),
  add constraint notification_logs_receipt_attempts_nonnegative check (receipt_check_attempts >= 0);

create index warranties_expiry_reminders_idx on public.warranties(expiry_date)
  where expiry_date is not null and status <> 'cancelled';
-- Deduplication is per warranty, reminder type, reminder key and expiry revision.
create unique index notification_logs_reminder_dedupe_idx
  on public.notification_logs(warranty_id, reminder_key, warranty_expiry_date);
create index notification_logs_retry_idx on public.notification_logs(status, next_attempt_at)
  where status in ('scheduled', 'failed');
create index notification_logs_receipts_idx on public.notification_logs(receipt_check_at)
  where status = 'sent' and provider_receipts <> '[]'::jsonb;

-- Clients can mark only their own notification rows as read. They cannot create or deliver logs.
revoke update on public.notification_logs from authenticated;
grant update (read_at) on public.notification_logs to authenticated;
create policy notification_logs_update_read_own on public.notification_logs
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Web Push subscriptions are JSON-validated in the authenticated client and again by the Edge Function.

-- One push destination belongs to one account. On a shared phone or browser, the account that
-- registers last takes over the token, so a previous user's reminders can never reach the next user.
-- Clients call this instead of writing device_tokens directly; it runs as owner only to remove the
-- other account's row, and always binds the new row to the caller's own auth.uid().
create or replace function public.register_device_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_endpoint text;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_platform not in ('ios', 'android', 'web') then raise exception 'Invalid platform'; end if;
  if p_token is null or length(btrim(p_token)) = 0 or length(p_token) > 8192 then raise exception 'Invalid device token'; end if;

  if p_platform = 'web' then
    begin
      v_endpoint := p_token::jsonb ->> 'endpoint';
    exception when others then
      raise exception 'Invalid web push subscription';
    end;
    if v_endpoint is null or v_endpoint !~ '^https://' then raise exception 'Invalid web push subscription'; end if;
    -- The same browser endpoint may be serialised differently; match on the endpoint itself.
    delete from public.device_tokens
      where platform = 'web' and device_token <> p_token
        and (case when device_token ~ '^\s*\{' then (device_token::jsonb ->> 'endpoint') end) = v_endpoint;
  end if;

  delete from public.device_tokens where device_token = p_token and user_id <> v_user;

  insert into public.device_tokens (user_id, device_token, platform)
    values (v_user, p_token, p_platform)
    on conflict (user_id, device_token) do update set platform = excluded.platform, updated_at = now();
end;
$$;

revoke all on function public.register_device_token(text, text) from public, anon;
grant execute on function public.register_device_token(text, text) to authenticated;

