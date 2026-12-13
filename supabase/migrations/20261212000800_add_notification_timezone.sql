-- Per-user time zone for warranty reminders. Additive and safe for existing rows:
-- null means "not reported yet" and the scheduler falls back to UTC, which is the previous behaviour.
-- The app reports the device's IANA time zone (for example Asia/Kolkata) when preferences are saved.
alter table public.notification_preferences
  add column timezone text,
  add constraint notification_preferences_timezone_format
    check (timezone is null or (length(timezone) between 1 and 64 and timezone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$'));

-- Reject names Postgres does not recognise, so the scheduler never receives an unusable zone.
create or replace function public.validate_notification_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.timezone is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown time zone';
  end if;
  return new;
end;
$$;

create trigger notification_preferences_validate_timezone
  before insert or update of timezone on public.notification_preferences
  for each row execute function public.validate_notification_timezone();

-- 000700 limited client updates to an explicit column list; extend it with the new column only.
grant update (timezone) on public.notification_preferences to authenticated;
