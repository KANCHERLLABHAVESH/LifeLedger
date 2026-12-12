-- Restrict authenticated clients to fields and operations needed by the notification UI.
-- Existing ownership RLS policies continue to scope each operation to auth.uid().
revoke update on public.notification_preferences from authenticated;
grant update (enabled, warranty_reminders_enabled, reminder_days, expired_follow_up_days, notification_channels)
  on public.notification_preferences to authenticated;

-- Push subscriptions are private credentials. Clients register/remove subscriptions only through
-- ownership-bound RPCs; server-side delivery continues to use the service role.
revoke all on public.device_tokens from public, anon, authenticated;

create or replace function public.remove_device_token(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  delete from public.device_tokens where user_id = v_user and device_token = p_token;
end;
$$;

revoke all on function public.remove_device_token(text) from public, anon;
grant execute on function public.remove_device_token(text) to authenticated;

-- Preserve checked Expo receipt outcomes after pending receipt IDs are cleared.
alter table public.notification_logs
  add column provider_receipt_results jsonb not null default '[]'::jsonb,
  add constraint notification_logs_receipt_results_valid
    check (jsonb_typeof(provider_receipt_results) = 'array' and pg_column_size(provider_receipt_results) <= 65536);
