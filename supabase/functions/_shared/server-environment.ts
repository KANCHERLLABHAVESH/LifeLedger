/**
 * Single place where Edge Functions read their environment.
 * Values come from Supabase Edge Function Secrets in the cloud (or `--env-file` when served locally);
 * deployed functions never read the repository's root `.env`. Never log the returned values.
 */
function read(name: string): string | null {
  const value = Deno.env.get(name)?.trim();
  return value ? value : null;
}

export type SupabaseServerEnvironment = { url: string; anonKey: string; serviceRoleKey: string };

/** Supabase injects these automatically into every Edge Function. */
export function supabaseServerEnvironment(): SupabaseServerEnvironment | null {
  const url = read('SUPABASE_URL');
  const anonKey = read('SUPABASE_ANON_KEY');
  const serviceRoleKey = read('SUPABASE_SERVICE_ROLE_KEY');
  return url && anonKey && serviceRoleKey ? { url, anonKey, serviceRoleKey } : null;
}

export type NotificationEnvironment = {
  cronSecret: string | null;
  expoAccessToken: string | null;
  webPushVapidKeysJson: string | null;
  webPushVapidSubject: string | null;
};

export function notificationEnvironment(): NotificationEnvironment {
  return {
    cronSecret: read('WARRANTY_REMINDER_CRON_SECRET'),
    expoAccessToken: read('EXPO_ACCESS_TOKEN'),
    webPushVapidKeysJson: read('WEB_PUSH_VAPID_KEYS_JSON'),
    webPushVapidSubject: read('WEB_PUSH_VAPID_SUBJECT'),
  };
}
