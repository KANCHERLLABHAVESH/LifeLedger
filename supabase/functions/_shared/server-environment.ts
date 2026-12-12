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

export type GoogleServiceAccount = { email: string; privateKeyPem: string };

export function googleServiceAccount(): GoogleServiceAccount | null {
  const email = read('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const privateKeyPem = read('GOOGLE_PRIVATE_KEY')?.replace(/\\n/g, '\n') ?? null;
  return email && privateKeyPem ? { email, privateKeyPem } : null;
}

export type DocumentAiEnvironment = { projectId: string; location: string; processorId: string };

export function documentAiEnvironment(): DocumentAiEnvironment | null {
  const projectId = read('GOOGLE_DOCUMENT_AI_PROJECT_ID');
  const location = read('GOOGLE_DOCUMENT_AI_LOCATION');
  const processorId = read('GOOGLE_DOCUMENT_AI_PROCESSOR_ID');
  return projectId && location && processorId ? { projectId, location, processorId } : null;
}

export type VertexAiEnvironment = { projectId: string; location: string; modelId: string };

/** Vertex AI reuses the Google Cloud project configured for Document AI. */
export function vertexAiEnvironment(): VertexAiEnvironment | null {
  const projectId = read('GOOGLE_DOCUMENT_AI_PROJECT_ID');
  if (!projectId) return null;
  return {
    projectId,
    location: read('VERTEX_AI_LOCATION') ?? 'global',
    modelId: read('VERTEX_AI_MODEL_ID') ?? 'gemini-3.8-flash',
  };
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
