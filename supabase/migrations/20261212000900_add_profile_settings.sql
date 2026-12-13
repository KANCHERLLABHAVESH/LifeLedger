-- Module 9: profile and regional settings, profile write limits, email mirroring and storage usage.
-- Additive only. Review and apply manually after 20261212000800; nothing here deletes or rewrites user data.

-- 1. Regional display preferences. Changing them never alters saved amounts or dates.
alter table public.profiles
  add column preferred_currency text,
  add column date_format text not null default 'system',
  add constraint profiles_preferred_currency_format check (preferred_currency is null or preferred_currency ~ '^[A-Z]{3}$'),
  add constraint profiles_date_format_valid check (date_format in ('system', 'dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd'));

-- Name and avatar rules. Enforced by a trigger only when the field itself is written, NOT by a CHECK
-- constraint: Postgres re-checks CHECK constraints (even NOT VALID ones) on every update of a row, so a
-- legacy row with a long OAuth name would otherwise block unrelated updates such as the email sync
-- below. Existing rows are never rewritten.
-- Avatars are either an external https URL (for example from Google sign-in) or a private storage
-- path inside the owner's own profile folder.
create or replace function public.validate_profile_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.full_name is distinct from old.full_name)
     and new.full_name is not null and length(new.full_name) > 100 then
    raise exception 'full_name must be 100 characters or fewer' using errcode = '23514';
  end if;
  if (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
     and not (new.avatar_url is null
       or (new.avatar_url ~ '^https://' and length(new.avatar_url) <= 2048)
       or new.avatar_url like new.id::text || '/profile/%') then
    raise exception 'avatar_url must be an https URL or a file in your own profile folder' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.validate_profile_fields() from public, anon, authenticated;

drop trigger if exists profiles_validate_fields on public.profiles;
create trigger profiles_validate_fields
  before insert or update of full_name, avatar_url on public.profiles
  for each row execute function public.validate_profile_fields();

-- New sign-ups: clamp provider metadata so account creation can never fail on the rules above.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 100), '');
  v_avatar text := new.raw_user_meta_data ->> 'avatar_url';
begin
  if v_avatar is not null and not (v_avatar ~ '^https://' and length(v_avatar) <= 2048) then
    v_avatar := null;
  end if;
  insert into public.profiles (id, full_name, email, avatar_url)
  values (new.id, v_name, new.email, v_avatar);
  insert into public.notification_preferences (user_id) values (new.id);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 2. Clients may edit only these profile fields. id, email and timestamps stay server-owned.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (full_name, avatar_url, preferred_currency, date_format) on public.profiles to authenticated;

-- 3. Keep the profile email in step with Supabase Auth after a confirmed email change.
create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

revoke execute on function public.sync_profile_email() from public, anon, authenticated;

create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- 4. Actual storage used by the caller's own files (documents, product images, avatar).
-- Sums object sizes recorded by Supabase Storage; only the caller's folder is ever read.
create or replace function public.get_my_storage_usage()
returns table (object_count bigint, total_bytes bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  return query
    select count(*)::bigint,
           coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]+$' then (o.metadata ->> 'size')::bigint else 0 end), 0)::bigint
    from storage.objects o
    where o.bucket_id = 'lifeledger-documents'
      and (storage.foldername(o.name))[1] = v_user::text;
end;
$$;

revoke all on function public.get_my_storage_usage() from public, anon;
grant execute on function public.get_my_storage_usage() to authenticated;
