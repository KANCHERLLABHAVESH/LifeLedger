-- =================================================================================================
-- LifeLedger warranty reminder schedule (pg_cron + pg_net + Vault)
-- =================================================================================================
-- MANUAL SETUP ONLY. This file is not a migration and is never applied by `supabase db push`.
-- Review it, then run ONE SECTION AT A TIME in the Supabase Dashboard SQL editor of the intended
-- project, only after the change has been approved.
--
-- Credentials never appear here. The job reads three values from Supabase Vault at run time:
--   lifeledger_supabase_url          https://<project-ref>.supabase.co   (no trailing slash)
--   lifeledger_publishable_key       the project's publishable (anon) key; it is public by design
--   lifeledger_warranty_cron_secret  a random secret of at least 32 characters; the SAME value must be
--                                    set as the Edge Function secret WARRANTY_REMINDER_CRON_SECRET
-- Never store the service-role key or any other private key in Vault for this job.
--
-- Prerequisites, in order:
--   1. Migrations through 20261213000100 are applied.
--   2. Function secrets are set (see docs/edge-function-secrets-inventory.md).
--   3. process-warranty-reminders is deployed (verify_jwt = false; it checks x-cron-secret itself).
--
-- Sections 1, 5, 6 and 7 are commented out on purpose so that running the whole file by mistake cannot
-- create placeholder secrets or disable/remove the job. Uncomment only the statement you need.
-- =================================================================================================


-- -------------------------------------------------------------------------------------------------
-- Section 0. Extensions (idempotent). pg_cron lives in pg_catalog on Supabase; pg_net in extensions.
-- -------------------------------------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;


-- -------------------------------------------------------------------------------------------------
-- Section 1. Create the Vault secrets (once). Prefer the Dashboard: Project Settings > Vault.
-- If you use SQL instead, replace each <placeholder> in the editor only, run it, and do not save the
-- query with real values in it. Generate the cron secret locally, for example:
--   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
-- -------------------------------------------------------------------------------------------------
-- select vault.create_secret('<https://your-project-ref.supabase.co>', 'lifeledger_supabase_url', 'LifeLedger project URL for the warranty reminder job');
-- select vault.create_secret('<publishable-key>', 'lifeledger_publishable_key', 'LifeLedger publishable key for the warranty reminder job');
-- select vault.create_secret('<random-cron-secret-32+-chars>', 'lifeledger_warranty_cron_secret', 'Shared secret sent as x-cron-secret to process-warranty-reminders');
--
-- To rotate a value later (then update the Edge Function secret to match for the cron secret):
-- select vault.update_secret((select id from vault.secrets where name = 'lifeledger_warranty_cron_secret'), '<new-random-secret>');


-- -------------------------------------------------------------------------------------------------
-- Section 2. Check the Vault secrets exist. Shows names and lengths only, never values.
-- Expect three rows; cron secret length >= 32; URL starts with https:// and has no trailing slash.
-- -------------------------------------------------------------------------------------------------
select
  name,
  length(decrypted_secret) as value_length,
  case when name = 'lifeledger_supabase_url'
       then decrypted_secret like 'https://%' and decrypted_secret not like '%/'
  end as url_format_ok
from vault.decrypted_secrets
where name in ('lifeledger_supabase_url', 'lifeledger_publishable_key', 'lifeledger_warranty_cron_secret')
order by name;


-- -------------------------------------------------------------------------------------------------
-- Section 3. Create (or update) the job. Every 15 minutes; each user's reminders open at 09:00 in
-- their own time zone, so a 15-minute cadence delivers within 15 minutes of that hour.
-- cron.schedule with an existing job name replaces that job, so re-running this is safe.
-- The 120 s pg_net timeout covers the function's 90 s processing budget.
-- -------------------------------------------------------------------------------------------------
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
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $$
);


-- -------------------------------------------------------------------------------------------------
-- Section 4. Check the job and its recent runs.
-- -------------------------------------------------------------------------------------------------
select jobid, jobname, schedule, active
from cron.job
where jobname = 'lifeledger-process-warranty-reminders';

-- Last 20 runs of the job (status 'succeeded' means the HTTP request was queued, not delivered).
select d.runid, d.status, d.return_message, d.start_time, d.end_time
from cron.job_run_details d
join cron.job j on j.jobid = d.jobid
where j.jobname = 'lifeledger-process-warranty-reminders'
order by d.start_time desc
limit 20;

-- HTTP responses from the function (pg_net keeps them for about 6 hours). Expect status_code 200 and a
-- JSON body of counts. 401 = cron secret mismatch; 500 = function secrets incomplete (see its logs).
select id, status_code, left(content::text, 300) as body_preview, timed_out, error_msg, created
from net._http_response
order by created desc
limit 20;


-- -------------------------------------------------------------------------------------------------
-- Section 5. Pause the job (keeps its definition).
-- -------------------------------------------------------------------------------------------------
-- select cron.alter_job(
--   job_id := (select jobid from cron.job where jobname = 'lifeledger-process-warranty-reminders'),
--   active := false
-- );


-- -------------------------------------------------------------------------------------------------
-- Section 6. Resume a paused job.
-- -------------------------------------------------------------------------------------------------
-- select cron.alter_job(
--   job_id := (select jobid from cron.job where jobname = 'lifeledger-process-warranty-reminders'),
--   active := true
-- );


-- -------------------------------------------------------------------------------------------------
-- Section 7. Remove the job completely (Vault secrets are left in place).
-- -------------------------------------------------------------------------------------------------
-- select cron.unschedule('lifeledger-process-warranty-reminders');


-- -------------------------------------------------------------------------------------------------
-- Section 8. Optional: trigger one run now (same request the job sends), then check Section 4.
-- -------------------------------------------------------------------------------------------------
-- select net.http_post(
--   url := (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_supabase_url')
--     || '/functions/v1/process-warranty-reminders',
--   headers := jsonb_build_object(
--     'Content-Type', 'application/json',
--     'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_publishable_key'),
--     'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'lifeledger_warranty_cron_secret')
--   ),
--   body := '{}'::jsonb,
--   timeout_milliseconds := 120000
-- );
