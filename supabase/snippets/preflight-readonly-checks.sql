-- LifeLedger production pre-flight checks. READ-ONLY: every statement is a SELECT.
-- Run in the Supabase Dashboard SQL Editor (project yzgumypotgpvgfmhonsd) before any migration.
-- Returns catalog facts and row COUNTS only: no emails, names, tokens or document contents.
-- Paste the results back (they contain no personal data) to decide on migration repair.

-- A. Migration history (expected today: no rows / table missing -> "history_table_exists = false").
select to_regclass('supabase_migrations.schema_migrations') is not null as history_table_exists;
-- If true, also run:  select version, name from supabase_migrations.schema_migrations order by version;

-- B. 0001/0002: tables, RLS flag and policy counts (expected: 7 tables, all rls_enabled = true).
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by 1;

-- C. 0001: exact policy names (expected 25 public policies from 0001; compare with the migration file).
select tablename, policyname, cmd from pg_policies where schemaname = 'public' order by 1, 2;

-- D. 0001: storage bucket and storage policies (expected: lifeledger-documents, public = false, 20 MiB, 4 policies).
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'lifeledger-documents';
select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1;

-- E. 0001: functions and triggers (expected: handle_new_user, set_updated_at; on_auth_user_created + *_set_updated_at).
select p.proname, p.prosecdef as security_definer, p.proconfig as settings
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') -- skip extension functions
order by 1;
select event_object_schema, event_object_table, trigger_name
from information_schema.triggers
where trigger_name = 'on_auth_user_created' or event_object_schema = 'public'
order by 1, 2, 3;

-- F. 0001/0002: indexes and constraints present today.
select tablename, indexname from pg_indexes where schemaname = 'public' order by 1, 2;
select conrelid::regclass as table_name, conname, contype from pg_constraint
where connamespace = 'public'::regnamespace
  and contype <> 'n' -- Postgres 18 lists NOT NULL as constraints; Supabase (15/17) does not
order by 1, 2;

-- G. Objects from 0003-0010 must be ABSENT (expected: every count = 0).
select
  (select count(*) from information_schema.columns where table_schema = 'public' and
     (table_name, column_name) in (('products','serial_number'),('warranties','provider_name'),('documents','extracted_text'),
       ('documents','ai_extraction_status'),('notification_preferences','notification_channels'),
       ('notification_logs','provider_receipt_results'),('notification_preferences','timezone'),('profiles','date_format'))) as later_columns,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in
     ('confirm_document_ai_extraction','register_device_token','remove_device_token','validate_notification_timezone',
      'sync_profile_email','get_my_storage_usage','validate_profile_fields','is_admin','get_my_role','bootstrap_admin')) as later_functions,
  (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('user_roles','admin_audit_log')) as later_tables;

-- H. Data compatibility with 0003-0010 (expected: every count = 0, otherwise that migration would roll back).
select
  (select count(*) from public.notification_preferences
     where cardinality(reminder_days) not between 1 and 10 or array_position(reminder_days, null) is not null
        or not (0 <= all(reminder_days)) or not (365 >= all(reminder_days))) as prefs_violating_0006,
  (select count(*) from public.notification_logs where status not in ('scheduled','processing','sent','failed','cancelled')) as logs_violating_0006,
  (select count(*) from public.profiles where full_name is not null and length(full_name) > 100) as long_names_info_only,
  (select count(*) from public.profiles where avatar_url is not null and avatar_url !~ '^https://') as non_https_avatars_info_only;

-- I. Volume affected by the migrations (counts only).
select
  (select count(*) from auth.users) as auth_users,
  (select count(*) from public.profiles) as profiles,
  (select count(*) from public.documents) as documents,
  (select count(*) from public.products) as products,
  (select count(*) from public.warranties) as warranties,
  (select count(*) from public.notification_preferences) as notification_preferences,
  (select count(*) from public.notification_logs) as notification_logs,
  (select count(*) from public.device_tokens) as device_tokens,
  (select count(*) from storage.objects where bucket_id = 'lifeledger-documents') as stored_files;

-- J. Extensions needed later by the reminder schedule (pg_cron, pg_net) and Vault secret NAMES only.
select extname, extversion from pg_extension where extname in ('pg_cron','pg_net','supabase_vault') order by 1;
select name from vault.secrets where name like 'lifeledger_%' order by 1;

-- K. Extra checks for docs/production-migration-readiness.md (all read-only).
-- K1. Server version and role used by the SQL Editor / CLI (expected current_user = postgres).
select current_setting('server_version') as server_version, current_user;
-- K2. Migration history schema (expected: no row).
select nspname from pg_namespace where nspname = 'supabase_migrations';
-- K3. Privileges the migrations need on auth.users (expected: all true).
--     SELECT: 0010 bootstrap lookup. UPDATE: 0005 row lock (select ... for update). TRIGGER: 0009 email-sync trigger.
select has_table_privilege(current_user, 'auth.users', 'SELECT') as can_select,
       has_table_privilege(current_user, 'auth.users', 'UPDATE') as can_lock_rows,
       has_table_privilege(current_user, 'auth.users', 'TRIGGER') as can_create_trigger;
-- K4. Exact check-constraint names 0006 relies on (expected: notification_logs_reminder_type_check,
--     notification_logs_status_check; notification_preferences_reminder_days_check, _check1, _check2).
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.notification_logs'::regclass, 'public.notification_preferences'::regclass) and contype = 'c'
order by 1, 2;
-- K5. Table privileges of API roles (expected after 0001: Supabase defaults, i.e. 7 privileges per table).
select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated')
group by 1, 2 order by 1, 2;
-- K6. Accounts available for the admin bootstrap (counts only).
select count(*) as auth_users, count(*) filter (where email_confirmed_at is not null) as confirmed_users from auth.users;
-- K7. Extensions available for the reminder schedule (not installed by this check).
select name, installed_version from pg_available_extensions where name in ('pg_cron', 'pg_net') order by 1;
