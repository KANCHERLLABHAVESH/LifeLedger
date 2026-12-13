-- Per-device push delivery tracking for warranty reminders.
--
-- Additive only: four new columns with safe defaults, one check that every existing row already
-- satisfies, and one partial index. No data is rewritten, nothing is dropped and no client privileges
-- change. Only the process-warranty-reminders Edge Function (service role) writes these columns.
--
-- Why: a reminder row is marked "sent" as soon as it reaches the user's in-app history, so a push that
-- failed temporarily (rate limit, push-service outage) was never retried. These columns let the
-- function retry only the devices that failed, without re-sending to devices that already received it.

alter table public.notification_logs
  add column if not exists delivered_device_ids uuid[] not null default '{}'::uuid[],
  add column if not exists push_retry_device_ids uuid[] not null default '{}'::uuid[],
  add column if not exists push_attempts integer not null default 0,
  add column if not exists push_retry_at timestamptz;

alter table public.notification_logs drop constraint if exists notification_logs_push_attempts_check;
alter table public.notification_logs
  add constraint notification_logs_push_attempts_check check (push_attempts between 0 and 20);

-- The push-retry pass looks up sent reminders whose device retry is due.
create index if not exists notification_logs_push_retry_idx
  on public.notification_logs (push_retry_at)
  where push_retry_at is not null and status = 'sent';

comment on column public.notification_logs.delivered_device_ids is 'device_tokens ids that accepted this reminder; never re-sent to. Written by the reminder Edge Function only.';
comment on column public.notification_logs.push_retry_device_ids is 'device_tokens ids with a temporary push failure awaiting retry. Written by the reminder Edge Function only.';
comment on column public.notification_logs.push_attempts is 'Push delivery passes made for this reminder (first send plus device retries).';
comment on column public.notification_logs.push_retry_at is 'When the next device-level push retry is due; null when none is pending.';
