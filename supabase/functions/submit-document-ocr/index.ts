// Saves OCR text recognised on the user's own device (ML Kit on Android/iOS, Tesseract.js/PDF.js on web).
// No file is downloaded and no external OCR provider is called. The OCR columns stay server-owned, so this
// function re-validates the session, ownership, file type and status before writing with the service role.
// @ts-ignore Deno Edge Runtime URL import.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { supabaseServerEnvironment } from '../_shared/server-environment.ts';
// @ts-ignore Deno can import the shared, dependency-free submission rules.
import { decideOcrSubmission, validateOcrSubmission } from '../../../lib/ocr/submission.ts';
// @ts-ignore Deno can import the shared, dependency-free OCR eligibility rules.
import { validateOcrRequest } from '../../../lib/ocr/validation.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const respond = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
// Generous ceiling for the JSON body: 1,000,000 characters of text can be up to ~4 MB as UTF-8.
const MAX_BODY_BYTES = 6 * 1024 * 1024;

type DocumentRow = { id: string; user_id: string; storage_path: string; file_type: string; extraction_status: string; extraction_started_at: string | null };

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'POST is required.' }, 405);

  const environment = supabaseServerEnvironment();
  if (!environment) return respond({ error: 'The OCR backend is not configured.' }, 500);
  const bearer = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return respond({ error: 'Authentication is required.' }, 401);
  const authClient = createClient(environment.url, environment.anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${bearer}` } } });
  const { data: auth, error: authError } = await authClient.auth.getUser(bearer);
  if (authError || !auth.user) return respond({ error: 'Your session is invalid or expired. Sign in again.' }, 401);

  const declaredLength = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return respond({ error: 'The recognised text is too large to store.' }, 413);
  let raw: string;
  try { raw = await request.text(); } catch { return respond({ error: 'A valid JSON request is required.' }, 400); }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return respond({ error: 'The recognised text is too large to store.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return respond({ error: 'A valid JSON request is required.' }, 400); }
  const check = validateOcrSubmission(body);
  if (!check.ok) return respond({ error: check.error }, check.status);
  const { documentId, text } = check.value;

  const admin = createClient(environment.url, environment.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: row, error: lookupError } = await admin.from('documents').select('id,user_id,storage_path,file_type,extraction_status,extraction_started_at').eq('id', documentId).eq('user_id', auth.user.id).maybeSingle();
  if (lookupError) return respond({ error: 'The document could not be checked.' }, 500);
  if (!row) return respond({ error: 'Document not found.' }, 404);
  const document = row as DocumentRow;
  const eligible = validateOcrRequest({ userId: auth.user.id, storagePath: document.storage_path, fileType: document.file_type });
  if (!eligible.valid) return respond({ error: 'This document is not eligible for OCR.' }, 400);

  const decision = decideOcrSubmission(document.extraction_status, document.extraction_started_at);
  if (decision === 'already-complete') return respond({ status: 'complete', message: 'Text extraction has already completed.' });
  if (decision === 'busy') return respond({ status: 'processing', message: 'Text extraction is already in progress.' }, 409);
  if (decision === 'conflict') return respond({ error: 'This document cannot be processed in its current state.' }, 409);

  const now = new Date().toISOString();
  let save = admin.from('documents').update({ extraction_status: 'complete', extracted_text: text, extraction_error: null, extraction_started_at: now, extraction_completed_at: now }).eq('id', document.id).eq('user_id', auth.user.id);
  // Conditional write: a concurrent submission (another device or tab) cannot overwrite the first result.
  if (decision === 'accept-stale') {
    save = save.eq('extraction_status', 'processing');
    save = document.extraction_started_at ? save.eq('extraction_started_at', document.extraction_started_at) : save.is('extraction_started_at', null);
  } else save = save.in('extraction_status', ['pending', 'failed', 'not_requested']);
  const { data: saved, error: saveError } = await save.select('id').maybeSingle();
  if (saveError) return respond({ error: 'The recognised text could not be saved. Try again.' }, 500);
  if (!saved) return respond({ status: 'complete', message: 'Another request already saved text for this document.' }, 409);
  return respond({ status: 'complete' });
});
