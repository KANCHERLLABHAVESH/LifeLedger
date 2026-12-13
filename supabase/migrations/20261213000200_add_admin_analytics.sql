-- Web admin dashboard: server-side, admin-only read APIs and audit logging.
--
-- Security model
-- * Every function below is SECURITY DEFINER with an empty search_path and starts with
--   public.assert_admin(), which raises SQLSTATE 42501 unless public.is_admin() is true for auth.uid().
--   The role comes only from public.user_roles (migration 20261212001000), never from the client.
-- * Execution is granted to `authenticated` only; anon and PUBLIC are revoked. A signed-in non-admin
--   gets an error and no data.
-- * Results are aggregates, plus a paged user directory (email, name, dates, status, counts). Nothing
--   returns document titles, extracted or invoice text, AI extraction data, storage paths, file URLs,
--   device tokens, password hashes, auth tokens, phone numbers or raw auth metadata.
-- * Viewing a user's details and searching the user directory are written to the append-only
--   public.admin_audit_log together with the acting admin's id. Clients still have no insert, update or
--   delete privilege on that table; rows can only be added by these fixed-purpose functions.
-- * Read-only otherwise: no function here changes user data, roles or accounts.
--
-- Additive and safe to re-run: create or replace, drop ... if exists, and the audit-log CHECK
-- constraints are only widened (every existing row still satisfies them).
--
-- Warranty states follow the app (lib/warranties/logic.ts): cancelled warranties are excluded;
-- no expiry date = unknown; expiry before today = expired; 0-30 days = expiring; otherwise active.
-- "Today" and daily buckets use UTC dates.

-- -------------------------------------------------------------------------------------------------
-- 1. Audit log: allow the new admin actions and outcomes.
-- -------------------------------------------------------------------------------------------------
do $$
declare
  v_name text;
begin
  -- Drop the existing action/outcome CHECKs by definition, whatever they are named.
  for v_name in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.admin_audit_log'::regclass and c.contype = 'c'
      and (pg_get_constraintdef(c.oid) like '%action%admin_bootstrap%' or pg_get_constraintdef(c.oid) like '%outcome%already_admin%')
  loop
    execute format('alter table public.admin_audit_log drop constraint %I', v_name);
  end loop;
end;
$$;

alter table public.admin_audit_log
  add constraint admin_audit_log_action_check
  check (action in ('admin_bootstrap', 'admin_view_user', 'admin_search_users'));
alter table public.admin_audit_log
  add constraint admin_audit_log_outcome_check
  check (outcome in ('granted', 'already_admin', 'missing_user', 'email_unconfirmed', 'invalid_email', 'viewed', 'not_found', 'searched'));

create index if not exists admin_audit_log_action_idx on public.admin_audit_log (action, occurred_at desc);

-- -------------------------------------------------------------------------------------------------
-- 2. Helpers (not callable by clients).
-- -------------------------------------------------------------------------------------------------
create or replace function public.assert_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
end;
$$;

-- Escapes LIKE wildcards in user-supplied search text.
create or replace function public.admin_like_pattern(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '%' || replace(replace(replace(left(btrim(coalesce(p_text, '')), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

-- Derived warranty state, matching the app.
create or replace function public.admin_warranty_state(p_status text, p_expiry date)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_status = 'cancelled' then 'cancelled'
    when p_expiry is null then 'unknown'
    when p_expiry < (now() at time zone 'utc')::date then 'expired'
    when p_expiry <= (now() at time zone 'utc')::date + 30 then 'expiring'
    else 'active'
  end;
$$;

-- Account status shown in the admin directory.
create or replace function public.admin_account_status(p_deleted timestamptz, p_banned timestamptz, p_confirmed timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_deleted is not null then 'deleted'
    when p_banned is not null and p_banned > now() then 'suspended'
    when p_confirmed is null then 'unconfirmed'
    else 'active'
  end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 3. Overview.
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_get_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_result jsonb;
begin
  perform public.assert_admin();

  select jsonb_build_object(
    'generated_at', now(),
    'users', (select jsonb_build_object(
        'total', count(*),
        'today', count(*) filter (where (u.created_at at time zone 'utc')::date = v_today),
        'last_7_days', count(*) filter (where u.created_at >= now() - interval '7 days'),
        'last_30_days', count(*) filter (where u.created_at >= now() - interval '30 days'))
      from auth.users u),
    'documents', (select jsonb_build_object(
        'total', count(*),
        'last_7_days', count(*) filter (where d.created_at >= now() - interval '7 days'))
      from public.documents d),
    'products', (select jsonb_build_object('total', count(*)) from public.products),
    'warranties', (select jsonb_build_object(
        'total', count(*) filter (where s.state <> 'cancelled'),
        'active', count(*) filter (where s.state = 'active'),
        'expiring', count(*) filter (where s.state = 'expiring'),
        'expired', count(*) filter (where s.state = 'expired'),
        'unknown', count(*) filter (where s.state = 'unknown'),
        'cancelled', count(*) filter (where s.state = 'cancelled'))
      from (select public.admin_warranty_state(w.status, w.expiry_date) as state from public.warranties w) s),
    'storage', (select jsonb_build_object(
        'objects', count(*),
        'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0))
      from storage.objects o where o.bucket_id = 'lifeledger-documents'),
    'ocr', (select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
      from (select d.extraction_status as status, count(*) as n from public.documents d group by 1) x),
    'registrations_daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'count', coalesce(c.n, 0)) order by g.day), '[]'::jsonb)
      from generate_series(v_today - 29, v_today, interval '1 day') as g(day)
      left join (select (u.created_at at time zone 'utc')::date as day, count(*) as n from auth.users u
                 where u.created_at >= v_today - 29 group by 1) c on c.day = g.day::date),
    'documents_daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'count', coalesce(c.n, 0)) order by g.day), '[]'::jsonb)
      from generate_series(v_today - 29, v_today, interval '1 day') as g(day)
      left join (select (d.created_at at time zone 'utc')::date as day, count(*) as n from public.documents d
                 where d.created_at >= v_today - 29 group by 1) c on c.day = g.day::date)
  ) into v_result;

  return v_result;
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 4. User directory (view-only) and user details. Both are audited.
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_list_users(p_search text default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_pattern text := public.admin_like_pattern(p_search);
  v_total bigint;
  v_rows jsonb;
begin
  perform public.assert_admin();

  -- Audit searches (first page only, so paging through results is one event). The search text is
  -- not stored, because it is often an email address; only its length is.
  if v_search is not null and v_offset = 0 then
    insert into public.admin_audit_log (actor, actor_user_id, action, outcome, details)
    values ('admin', (select auth.uid()), 'admin_search_users', 'searched', jsonb_build_object('query_length', length(v_search)));
  end if;

  select count(*) into v_total
  from auth.users u left join public.profiles p on p.id = u.id
  where v_search is null or u.email ilike v_pattern or p.full_name ilike v_pattern or u.id::text = lower(v_search);

  select coalesce(jsonb_agg(r.row order by r.created_at desc, r.id), '[]'::jsonb) into v_rows
  from (
    select u.id, u.created_at, jsonb_build_object(
      'id', u.id,
      'email', u.email,
      'full_name', p.full_name,
      'created_at', u.created_at,
      'last_sign_in_at', u.last_sign_in_at,
      'status', public.admin_account_status(u.deleted_at, u.banned_until, u.email_confirmed_at),
      'role', coalesce((select ur.role from public.user_roles ur where ur.user_id = u.id), 'user'),
      'documents', (select count(*) from public.documents d where d.user_id = u.id),
      'products', (select count(*) from public.products pr where pr.user_id = u.id),
      'warranties', (select count(*) from public.warranties w where w.user_id = u.id and w.status <> 'cancelled')
    ) as row
    from auth.users u left join public.profiles p on p.id = u.id
    where v_search is null or u.email ilike v_pattern or p.full_name ilike v_pattern or u.id::text = lower(v_search)
    order by u.created_at desc, u.id
    limit v_limit offset v_offset
  ) r;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'rows', v_rows);
end;
$$;

create or replace function public.admin_get_user(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform public.assert_admin();
  if p_user_id is null then
    raise exception 'User id is required' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'full_name', p.full_name,
    'created_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'email_confirmed_at', u.email_confirmed_at,
    'status', public.admin_account_status(u.deleted_at, u.banned_until, u.email_confirmed_at),
    'providers', coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb),
    'role', coalesce((select ur.role from public.user_roles ur where ur.user_id = u.id), 'user'),
    'preferred_currency', p.preferred_currency,
    'date_format', p.date_format,
    'timezone', (select np.timezone from public.notification_preferences np where np.user_id = u.id),
    'reminders_enabled', (select np.enabled and np.warranty_reminders_enabled from public.notification_preferences np where np.user_id = u.id),
    'counts', jsonb_build_object(
      'documents', (select count(*) from public.documents d where d.user_id = u.id),
      'products', (select count(*) from public.products pr where pr.user_id = u.id),
      'devices', (select count(*) from public.device_tokens t where t.user_id = u.id)),
    'warranties', (select jsonb_build_object(
        'total', count(*) filter (where s.state <> 'cancelled'),
        'active', count(*) filter (where s.state = 'active'),
        'expiring', count(*) filter (where s.state = 'expiring'),
        'expired', count(*) filter (where s.state = 'expired'),
        'unknown', count(*) filter (where s.state = 'unknown'))
      from (select public.admin_warranty_state(w.status, w.expiry_date) as state from public.warranties w where w.user_id = u.id) s),
    'storage', (select jsonb_build_object(
        'objects', count(*),
        'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0))
      from storage.objects o where o.bucket_id = 'lifeledger-documents' and (storage.foldername(o.name))[1] = u.id::text)
  ) into v_result
  from auth.users u left join public.profiles p on p.id = u.id
  where u.id = p_user_id;

  insert into public.admin_audit_log (actor, actor_user_id, action, outcome, target_user_id)
  values ('admin', (select auth.uid()), 'admin_view_user', case when v_result is null then 'not_found' else 'viewed' end,
          case when v_result is null then null else p_user_id end);

  return v_result;  -- null when the user does not exist
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 5. Documents and storage (aggregates; recent activity has no titles, owners or paths).
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_get_document_analytics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 7), 365);
  v_today date := (now() at time zone 'utc')::date;
  v_result jsonb;
begin
  perform public.assert_admin();

  select jsonb_build_object(
    'days', v_days,
    'total', (select count(*) from public.documents),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', x.k, 'count', x.n) order by x.n desc, x.k), '[]'::jsonb)
      from (select d.document_type as k, count(*) as n from public.documents d group by 1) x),
    'by_file_type', (select coalesce(jsonb_agg(jsonb_build_object('key', x.k, 'count', x.n) order by x.n desc, x.k), '[]'::jsonb)
      from (select d.file_type as k, count(*) as n from public.documents d group by 1) x),
    'storage', (select jsonb_build_object(
        'objects', count(*),
        'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0),
        'users_with_files', count(distinct (storage.foldername(o.name))[1]))
      from storage.objects o where o.bucket_id = 'lifeledger-documents'),
    'uploads_daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'count', coalesce(c.n, 0)) order by g.day), '[]'::jsonb)
      from generate_series(v_today - (v_days - 1), v_today, interval '1 day') as g(day)
      left join (select (d.created_at at time zone 'utc')::date as day, count(*) as n from public.documents d
                 where d.created_at >= v_today - (v_days - 1) group by 1) c on c.day = g.day::date),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object(
          'created_at', x.created_at, 'document_type', x.document_type, 'file_type', x.file_type,
          'ocr_status', x.extraction_status, 'ai_status', x.ai_extraction_status) order by x.created_at desc), '[]'::jsonb)
      from (select d.created_at, d.document_type, d.file_type, d.extraction_status, d.ai_extraction_status
            from public.documents d order by d.created_at desc limit 15) x)
  ) into v_result;

  return v_result;
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 6. OCR and invoice extraction monitoring (no extracted text, no AI data).
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_get_ocr_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform public.assert_admin();

  select jsonb_build_object(
    'ocr', (select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb)
      from (select d.extraction_status as k, count(*) as n from public.documents d group by 1) x),
    'ai', (select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb)
      from (select d.ai_extraction_status as k, count(*) as n from public.documents d group by 1) x),
    'ocr_avg_seconds', (select round(avg(extract(epoch from (d.extraction_completed_at - d.extraction_started_at)))::numeric, 1)
      from public.documents d
      where d.extraction_status = 'complete' and d.extraction_started_at is not null and d.extraction_completed_at >= d.extraction_started_at),
    'last_7_days', (select jsonb_build_object(
        'ocr_complete', count(*) filter (where d.extraction_status = 'complete'),
        'ocr_failed', count(*) filter (where d.extraction_status = 'failed'),
        'ai_confirmed', count(*) filter (where d.ai_extraction_status = 'confirmed'),
        'ai_failed', count(*) filter (where d.ai_extraction_status = 'failed'))
      from public.documents d where d.updated_at >= now() - interval '7 days'),
    'stuck_processing', (select count(*) from public.documents d
      where (d.extraction_status = 'processing' and coalesce(d.extraction_started_at, d.updated_at) < now() - interval '30 minutes')
         or (d.ai_extraction_status = 'processing' and coalesce(d.ai_extraction_started_at, d.updated_at) < now() - interval '30 minutes')),
    'recent_failures', (select coalesce(jsonb_agg(f.row order by f.at desc), '[]'::jsonb)
      from (
        select x.at, jsonb_build_object('document_id', x.id, 'stage', x.stage, 'failed_at', x.at, 'error', x.err) as row
        from (
          select d.id, 'ocr' as stage, coalesce(d.extraction_completed_at, d.updated_at) as at, left(d.extraction_error, 200) as err
          from public.documents d where d.extraction_status = 'failed'
          union all
          select d.id, 'invoice_extraction', coalesce(d.ai_extraction_completed_at, d.updated_at), left(d.ai_extraction_error, 200)
          from public.documents d where d.ai_extraction_status = 'failed'
        ) x order by x.at desc limit 20
      ) f)
  ) into v_result;

  return v_result;
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 7. Warranty analytics.
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_get_warranty_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', (now() at time zone 'utc'))::date;
  v_result jsonb;
begin
  perform public.assert_admin();

  select jsonb_build_object(
    'states', (select jsonb_build_object(
        'total', count(*) filter (where s.state <> 'cancelled'),
        'active', count(*) filter (where s.state = 'active'),
        'expiring', count(*) filter (where s.state = 'expiring'),
        'expired', count(*) filter (where s.state = 'expired'),
        'unknown', count(*) filter (where s.state = 'unknown'),
        'cancelled', count(*) filter (where s.state = 'cancelled'))
      from (select public.admin_warranty_state(w.status, w.expiry_date) as state from public.warranties w) s),
    'expiry_buckets', (select jsonb_build_array(
        jsonb_build_object('key', '0-7', 'count', count(*) filter (where w.expiry_date between v_today and v_today + 7)),
        jsonb_build_object('key', '8-30', 'count', count(*) filter (where w.expiry_date between v_today + 8 and v_today + 30)),
        jsonb_build_object('key', '31-90', 'count', count(*) filter (where w.expiry_date between v_today + 31 and v_today + 90)),
        jsonb_build_object('key', '91-365', 'count', count(*) filter (where w.expiry_date between v_today + 91 and v_today + 365)),
        jsonb_build_object('key', '365+', 'count', count(*) filter (where w.expiry_date > v_today + 365)))
      from public.warranties w where w.status <> 'cancelled'),
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('key', x.k, 'count', x.n) order by x.n desc, x.k), '[]'::jsonb)
      from (select coalesce(w.warranty_type, 'unspecified') as k, count(*) as n from public.warranties w where w.status <> 'cancelled' group by 1) x),
    'created_monthly', (select coalesce(jsonb_agg(jsonb_build_object('month', g.month::date, 'count', coalesce(c.n, 0)) order by g.month), '[]'::jsonb)
      from generate_series(v_month - interval '11 months', v_month, interval '1 month') as g(month)
      left join (select date_trunc('month', (w.created_at at time zone 'utc'))::date as month, count(*) as n from public.warranties w
                 where w.created_at >= v_month - interval '11 months' group by 1) c on c.month = g.month::date),
    'expiring_monthly', (select coalesce(jsonb_agg(jsonb_build_object('month', g.month::date, 'count', coalesce(c.n, 0)) order by g.month), '[]'::jsonb)
      from generate_series(v_month, v_month + interval '11 months', interval '1 month') as g(month)
      left join (select date_trunc('month', w.expiry_date)::date as month, count(*) as n from public.warranties w
                 where w.status <> 'cancelled' and w.expiry_date >= v_month group by 1) c on c.month = g.month::date)
  ) into v_result;

  return v_result;
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 8. System activity: notifications, devices and a recent-event feed built from existing tables.
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_get_system_activity()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  perform public.assert_admin();

  select jsonb_build_object(
    'notifications', (select jsonb_build_object(
        'by_status', (select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb)
          from (select l.status as k, count(*) as n from public.notification_logs l group by 1) x),
        'sent_7_days', (select count(*) from public.notification_logs l where l.status = 'sent' and l.sent_at >= now() - interval '7 days'),
        'failed_7_days', (select count(*) from public.notification_logs l where l.status = 'failed' and l.scheduled_at >= now() - interval '7 days'),
        'push_retries_pending', (select count(*) from public.notification_logs l where l.status = 'sent' and l.push_retry_at is not null),
        'unread', (select count(*) from public.notification_logs l where l.status = 'sent' and l.read_at is null))),
    'devices', (select coalesce(jsonb_object_agg(x.k, x.n), '{}'::jsonb)
      from (select t.platform as k, count(*) as n from public.device_tokens t group by 1) x),
    'recent_notification_failures', (select coalesce(jsonb_agg(jsonb_build_object(
          'at', x.at, 'status', x.status, 'attempts', x.attempts, 'error', x.err) order by x.at desc), '[]'::jsonb)
      from (select coalesce(l.next_attempt_at, l.scheduled_at) as at, l.status, l.attempts, left(l.last_error, 200) as err
            from public.notification_logs l
            where l.last_error is not null and l.status in ('failed', 'sent')
            order by coalesce(l.next_attempt_at, l.scheduled_at) desc limit 10) x),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'detail', e.detail) order by e.at desc), '[]'::jsonb)
      from (
        (select u.created_at as at, 'user_registered' as kind, null::text as detail from auth.users u order by u.created_at desc limit 10)
        union all
        (select d.created_at, 'document_uploaded', d.document_type from public.documents d order by d.created_at desc limit 10)
        union all
        (select w.created_at, 'warranty_created', coalesce(w.warranty_type, 'unspecified') from public.warranties w order by w.created_at desc limit 10)
        union all
        (select coalesce(d.extraction_completed_at, d.updated_at), 'ocr_failed', null from public.documents d where d.extraction_status = 'failed' order by 1 desc limit 10)
        union all
        (select coalesce(d.ai_extraction_completed_at, d.updated_at), 'invoice_extraction_failed', null from public.documents d where d.ai_extraction_status = 'failed' order by 1 desc limit 10)
        union all
        (select l.scheduled_at, 'reminder_failed', null from public.notification_logs l where l.status = 'failed' order by l.scheduled_at desc limit 10)
        union all
        (select a.occurred_at, 'admin_action', a.action from public.admin_audit_log a order by a.occurred_at desc limit 10)
        order by 1 desc limit 30
      ) e)
  ) into v_result;

  return v_result;
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 9. Audit log with actor and target identity, search and filters.
-- -------------------------------------------------------------------------------------------------
create or replace function public.admin_list_audit_log(
  p_action text default null,
  p_outcome text default null,
  p_search text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_pattern text := public.admin_like_pattern(p_search);
  v_total bigint;
  v_rows jsonb;
begin
  perform public.assert_admin();

  with filtered as (
    select a.*, actor_u.email as actor_email, target_u.email as target_email
    from public.admin_audit_log a
    left join auth.users actor_u on actor_u.id = a.actor_user_id
    left join auth.users target_u on target_u.id = a.target_user_id
    where (nullif(p_action, '') is null or a.action = p_action)
      and (nullif(p_outcome, '') is null or a.outcome = p_outcome)
      and (p_from is null or a.occurred_at >= p_from)
      and (p_to is null or a.occurred_at < p_to)
      and (v_search is null or actor_u.email ilike v_pattern or target_u.email ilike v_pattern
           or a.actor_user_id::text = lower(v_search) or a.target_user_id::text = lower(v_search))
  )
  select (select count(*) from filtered),
         (select coalesce(jsonb_agg(jsonb_build_object(
            'id', f.id, 'occurred_at', f.occurred_at, 'actor', f.actor, 'actor_user_id', f.actor_user_id,
            'actor_email', f.actor_email, 'action', f.action, 'outcome', f.outcome,
            'target_user_id', f.target_user_id, 'target_email', f.target_email, 'details', f.details)
            order by f.occurred_at desc, f.id desc), '[]'::jsonb)
          from (select * from filtered order by occurred_at desc, id desc limit v_limit offset v_offset) f)
  into v_total, v_rows;

  return jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'rows', v_rows);
end;
$$;

-- -------------------------------------------------------------------------------------------------
-- 10. Privileges: helpers are server-internal; admin APIs are callable by signed-in users only and
--     authorize inside the function.
-- -------------------------------------------------------------------------------------------------
revoke all on function public.assert_admin() from public, anon, authenticated;
revoke all on function public.admin_like_pattern(text) from public, anon, authenticated;
revoke all on function public.admin_warranty_state(text, date) from public, anon, authenticated;
revoke all on function public.admin_account_status(timestamptz, timestamptz, timestamptz) from public, anon, authenticated;

revoke all on function public.admin_get_overview() from public, anon;
revoke all on function public.admin_list_users(text, integer, integer) from public, anon;
revoke all on function public.admin_get_user(uuid) from public, anon;
revoke all on function public.admin_get_document_analytics(integer) from public, anon;
revoke all on function public.admin_get_ocr_analytics() from public, anon;
revoke all on function public.admin_get_warranty_analytics() from public, anon;
revoke all on function public.admin_get_system_activity() from public, anon;
revoke all on function public.admin_list_audit_log(text, text, text, timestamptz, timestamptz, integer, integer) from public, anon;

grant execute on function public.admin_get_overview() to authenticated;
grant execute on function public.admin_list_users(text, integer, integer) to authenticated;
grant execute on function public.admin_get_user(uuid) to authenticated;
grant execute on function public.admin_get_document_analytics(integer) to authenticated;
grant execute on function public.admin_get_ocr_analytics() to authenticated;
grant execute on function public.admin_get_warranty_analytics() to authenticated;
grant execute on function public.admin_get_system_activity() to authenticated;
grant execute on function public.admin_list_audit_log(text, text, text, timestamptz, timestamptz, integer, integer) to authenticated;
