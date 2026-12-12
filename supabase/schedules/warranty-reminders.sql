-- MANUAL SETUP ONLY. Review and run in the intended Supabase project's SQL editor.
-- Requires pg_cron, pg_net, and Vault. Never put a service-role key here.
-- First create these Vault secrets using the Supabase Dashboard Vault UI:
--   lifeledger_supabase_url          = https://<project-ref>.supabase.co
--   lifeledger_publishable_key       = <Supabase publishable key>
--   lifeledger_warranty_cron_secret  = a long random secret, also set as the
--                                     Edge Function secret WARRANTY_REMINDER_CRON_SECRET

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'lifeledger-process-warranty-reminders',
  '*/15 * * * *',
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_supabase_url')
        || '/functions/v1/process-warranty-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_publishable_key'),
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_warranty_cron_secret')
      ),
      body := '{}'::jsonb
    );
  $$
);
