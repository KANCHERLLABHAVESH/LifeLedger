import { createClient } from 'npm:@supabase/supabase-js@2';
import { supabaseServerEnvironment } from '../_shared/server-environment.ts';

// Deletes the CALLER's own account only. The user id always comes from the verified session token,
// never from the request body. Keep JWT verification enabled for this function.
const BUCKET = 'lifeledger-documents';
const CONFIRMATION = 'DELETE';
const MAX_FOLDER_DEPTH = 6;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'POST is required.' }, 405);
  const environment = supabaseServerEnvironment();
  if (!environment) return json({ error: 'Account deletion is not configured.' }, 500);

  const bearer = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return json({ error: 'Authentication is required.' }, 401);
  const authClient = createClient(environment.url, environment.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await authClient.auth.getUser(bearer);
  const userId = auth?.user?.id;
  if (authError || !userId || !uuid.test(userId)) return json({ error: 'Authentication is required.' }, 401);

  let body: { confirmation?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'A JSON body is required.' }, 400); }
  if (body.confirmation !== CONFIRMATION) return json({ error: `Type ${CONFIRMATION} to confirm account deletion.` }, 400);

  const admin = createClient(environment.url, environment.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    // 1. Remove only objects inside the caller's own folder. Safe to retry if interrupted.
    const paths = await listFolder(admin, userId, 0);
    const owned = paths.filter((path) => path.startsWith(`${userId}/`));
    for (let index = 0; index < owned.length; index += 100) {
      const { error } = await admin.storage.from(BUCKET).remove(owned.slice(index, index + 100));
      if (error) throw new Error('storage');
    }
    // 2. Delete the auth user. Profiles, documents, products, warranties, notification data and
    // device tokens reference auth.users with ON DELETE CASCADE, so only this user's rows go.
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) throw new Error('auth');
    return json({ deleted: true, removedFiles: owned.length });
  } catch (cause) {
    const stage = cause instanceof Error ? cause.message : 'unknown';
    console.error(`delete-account failed at stage: ${stage}`);
    return json({ error: stage === 'auth'
      ? 'Your files were removed but the account could not be deleted. Please try again.'
      : 'Your account could not be deleted. Please try again.' }, 500);
  }
});

async function listFolder(admin: ReturnType<typeof createClient>, prefix: string, depth: number): Promise<string[]> {
  if (depth > MAX_FOLDER_DEPTH) return [];
  const files: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw new Error('storage');
    for (const item of data ?? []) {
      const path = `${prefix}/${item.name}`;
      // Folders are returned without an id; descend into them.
      if (item.id === null) files.push(...await listFolder(admin, path, depth + 1));
      else files.push(path);
    }
    if ((data ?? []).length < 1000) return files;
  }
}
