// Deno resolves this URL import in Supabase Edge Runtime (not the Expo/Node resolver).
// eslint-disable-next-line import/no-unresolved
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { documentAiEnvironment, googleServiceAccount, supabaseServerEnvironment } from '../_shared/server-environment.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const bucket = 'lifeledger-documents';
const maxBytes = 20 * 1024 * 1024;
const supportedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

type DocumentRow = {
  id: string; user_id: string; storage_path: string; file_type: string;
  extraction_status: string; extraction_started_at: string | null;
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function hasExpectedSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mime === 'image/webp') return bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP';
  if (mime === 'application/pdf') return bytes.length >= 5 && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  return false;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function base64Url(bytes: Uint8Array): string {
  return base64(bytes).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function encodeJson(value: unknown): string { return base64Url(new TextEncoder().encode(JSON.stringify(value))); }

async function googleAccessToken(): Promise<string> {
  const account = googleServiceAccount();
  if (!account) throw new Error('Google Document AI credentials are not configured on the server.');
  const { email, privateKeyPem } = account;
  const pemContent = privateKeyPem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const privateKey = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pemContent), c => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({ iss: email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(unsigned)));
  const assertion = `${unsigned}.${base64Url(signature)}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!response.ok) throw new Error('Could not authenticate with the OCR provider. Check server-side Google credentials and API configuration.');
  const token = await response.json();
  if (typeof token.access_token !== 'string') throw new Error('The OCR provider did not return an access token.');
  return token.access_token;
}

// Only the run that owns the claim (same extraction_started_at) may finish it; a slow run that was
// taken over after the stale timeout must not overwrite the newer run's result.
async function markFailed(admin: ReturnType<typeof createClient>, document: DocumentRow, message: string, startedAt: string): Promise<void> {
  await admin.from('documents').update({ extraction_status: 'failed', extraction_error: message.slice(0, 1000), extraction_completed_at: null }).eq('id', document.id).eq('user_id', document.user_id).eq('extraction_status', 'processing').eq('extraction_started_at', startedAt);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'POST is required.' }, 405);

  const supabaseEnvironment = supabaseServerEnvironment();
  if (!supabaseEnvironment) return jsonResponse({ error: 'The OCR backend is not configured.' }, 500);
  const { url: supabaseUrl, anonKey, serviceRoleKey } = supabaseEnvironment;
  const authorization = request.headers.get('Authorization');
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return jsonResponse({ error: 'Authentication is required.' }, 401);

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${bearer}` } } });
  const { data: auth, error: authError } = await authClient.auth.getUser(bearer);
  if (authError || !auth.user) return jsonResponse({ error: 'Your session is invalid or expired. Sign in again.' }, 401);

  let body: { documentId?: unknown };
  try { body = await request.json(); } catch { return jsonResponse({ error: 'A valid JSON request is required.' }, 400); }
  if (typeof body.documentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.documentId)) return jsonResponse({ error: 'A valid document ID is required.' }, 400);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: row, error: lookupError } = await admin.from('documents').select('id,user_id,storage_path,file_type,extraction_status,extraction_started_at').eq('id', body.documentId).eq('user_id', auth.user.id).maybeSingle();
  if (lookupError) return jsonResponse({ error: 'The document could not be checked.' }, 500);
  if (!row) return jsonResponse({ error: 'Document not found.' }, 404);
  const document = row as DocumentRow;
  if (!document.storage_path.startsWith(`${auth.user.id}/`) || !supportedMimeTypes.has(document.file_type)) return jsonResponse({ error: 'This document is not eligible for OCR.' }, 400);

  if (document.extraction_status === 'complete') return jsonResponse({ status: 'complete', message: 'Text extraction has already completed.' });
  const wasProcessing = document.extraction_status === 'processing';
  const priorStartedAt = document.extraction_started_at ? Date.parse(document.extraction_started_at) : Number.NaN;
  const staleProcessing = wasProcessing && (!Number.isFinite(priorStartedAt) || Date.now() - priorStartedAt >= 5 * 60 * 1000);
  if (wasProcessing && !staleProcessing) return jsonResponse({ status: 'processing', message: 'Text extraction is already in progress.' }, 202);
  if (!wasProcessing && !['pending', 'failed', 'not_requested'].includes(document.extraction_status)) return jsonResponse({ error: 'This document cannot be processed in its current state.' }, 409);

  const startedAt = new Date().toISOString();
  let claimQuery = admin.from('documents').update({ extraction_status: 'processing', extraction_error: null, extraction_started_at: startedAt, extraction_completed_at: null, extracted_text: null }).eq('id', document.id).eq('user_id', auth.user.id);
  if (staleProcessing) {
    claimQuery = claimQuery.eq('extraction_status', 'processing');
    claimQuery = document.extraction_started_at ? claimQuery.eq('extraction_started_at', document.extraction_started_at) : claimQuery.is('extraction_started_at', null);
  } else claimQuery = claimQuery.in('extraction_status', ['pending', 'failed', 'not_requested']);
  const { data: claimed, error: claimError } = await claimQuery.select('id').maybeSingle();
  if (claimError) return jsonResponse({ error: 'The document could not be queued for OCR.' }, 500);
  if (!claimed) return jsonResponse({ status: 'processing', message: 'Another OCR request has already claimed this document.' }, 202);

  try {
    const { data: file, error: downloadError } = await admin.storage.from(bucket).download(document.storage_path);
    if (downloadError || !file) throw new Error('The private document file could not be downloaded.');
    if (file.size <= 0 || file.size > maxBytes) throw new Error('OCR files must contain data and be no larger than 20 MiB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength <= 0 || bytes.byteLength > maxBytes) throw new Error('OCR files must contain data and be no larger than 20 MiB.');
    if (!hasExpectedSignature(bytes, document.file_type)) throw new Error('The document contents do not match its recorded file type.');

    const documentAi = documentAiEnvironment();
    if (!documentAi) throw new Error('Google Document AI processor settings are not configured on the server.');
    const { projectId, location, processorId } = documentAi;
    const token = await googleAccessToken();
    const endpoint = `https://${location}-documentai.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/processors/${encodeURIComponent(processorId)}:process`;
    const providerResponse = await fetch(endpoint, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawDocument: { content: base64(bytes), mimeType: document.file_type } }),
    });
    if (!providerResponse.ok) throw new Error('The OCR provider could not process this file. Check that the processor supports its page count and format.');
    const providerResult = await providerResponse.json();
    const extractedText = typeof providerResult.document?.text === 'string' ? providerResult.document.text.trim() : '';
    if (!extractedText) throw new Error('No readable text was found in this document.');
    if (extractedText.length > 1_000_000) throw new Error('The OCR result is too large to store.');

    const { error: saveError } = await admin.from('documents').update({ extraction_status: 'complete', extracted_text: extractedText, extraction_error: null, extraction_completed_at: new Date().toISOString() }).eq('id', document.id).eq('user_id', auth.user.id).eq('extraction_status', 'processing').eq('extraction_started_at', startedAt);
    if (saveError) throw new Error('The extracted text could not be saved. Retry OCR to try again.');
    return jsonResponse({ status: 'complete' });
  } catch (cause) {
    const safeMessage = cause instanceof Error ? cause.message : 'OCR processing failed. Please retry.';
    await markFailed(admin, document, safeMessage, startedAt);
    return jsonResponse({ status: 'failed', error: safeMessage });
  }
});
