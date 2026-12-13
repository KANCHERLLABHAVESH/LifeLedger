// Server-side invoice extraction. Reads the stored OCR text (never the original file) and runs the
// deterministic parser shared with the app. No external API, model or paid service is called.
// @ts-ignore Deno Edge Runtime URL import.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { supabaseServerEnvironment } from '../_shared/server-environment.ts';
// @ts-ignore Deno can import the shared, dependency-free parser.
import { parseInvoiceText } from '../../../lib/invoice-parser/parser.ts';
// @ts-ignore Deno can import the shared, dependency-free validator.
import { enforceEvidence, validateInvoiceExtraction } from '../../../lib/ai-extraction/schema.ts';
// @ts-ignore Deno can import the shared, dependency-free workflow guards.
import { decideExtractionClaim, invoiceExtractionAccessError } from '../../../lib/ai-extraction/workflow.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const respond = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'POST is required.' }, 405);
  const supabaseEnvironment = supabaseServerEnvironment();
  if (!supabaseEnvironment) return respond({ error: 'The extraction backend is not configured.' }, 500);
  const { url, anonKey: anon, serviceRoleKey: service } = supabaseEnvironment;
  const bearer = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return respond({ error: 'Authentication is required.' }, 401);
  const authClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${bearer}` } } });
  const { data: auth, error: authError } = await authClient.auth.getUser(bearer);
  if (authError || !auth.user) return respond({ error: 'Your session is invalid or expired.' }, 401);
  let body: { documentId?: unknown; action?: unknown; payload?: unknown };
  try { body = await request.json(); } catch { return respond({ error: 'A valid JSON body is required.' }, 400); }
  if (typeof body.documentId !== 'string' || !uuid.test(body.documentId)) return respond({ error: 'A valid document ID is required.' }, 400);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: doc, error: lookupError } = await admin.from('documents').select('id,user_id,document_type,extraction_status,extracted_text,ai_extraction_status,ai_extraction_data,ai_extraction_started_at').eq('id', body.documentId).eq('user_id', auth.user.id).maybeSingle();
  if (lookupError) return respond({ error: 'The document could not be checked.' }, 500);
  const accessError = invoiceExtractionAccessError(doc, auth.user.id, body.documentId);
  if (accessError) return respond({ error: accessError }, accessError === 'Document not found.' ? 404 : accessError.startsWith('Complete OCR') ? 409 : 400);
  if (typeof doc.extracted_text !== 'string') return respond({ error: 'Complete OCR before requesting invoice extraction.' }, 409);
  if (doc.extracted_text.length > 200_000) return respond({ error: 'This document contains too much OCR text for a safe extraction request.' }, 413);
  if (body.action === 'confirm') {
    let payload: unknown;
    try { payload = validateInvoiceExtraction(body.payload); } catch (cause) { return respond({ error: cause instanceof Error ? cause.message : 'Invalid extraction data.' }, 400); }
    const { data, error } = await admin.rpc('confirm_document_ai_extraction', { p_user_id: auth.user.id, p_document_id: doc.id, p_payload: payload });
    if (error) return respond({ error: 'Confirmed data could not be saved. Review the values and try again.' }, 409);
    return respond({ result: data });
  }
  if (body.action === 'cancel') {
    if (doc.ai_extraction_status !== 'review') return respond({ error: 'Only a draft awaiting review can be cancelled.' }, 409);
    const { error } = await admin.from('documents').update({ ai_extraction_status: 'cancelled', ai_extraction_data: null, ai_extraction_error: null }).eq('id', doc.id).eq('user_id', auth.user.id).eq('ai_extraction_status', 'review');
    return error ? respond({ error: 'The extraction draft could not be cancelled.' }, 500) : respond({ status: 'cancelled' });
  }
  const claimDecision = decideExtractionClaim(doc.ai_extraction_status, doc.ai_extraction_started_at);
  if (claimDecision === 'return-existing') return respond({ status: doc.ai_extraction_status, data: doc.ai_extraction_data });
  if (claimDecision === 'processing') return respond({ status: 'processing' }, 202);
  if (claimDecision === 'conflict') return respond({ error: 'Extraction is not available in its current state.' }, 409);
  const staleProcessing = claimDecision === 'claim-stale';
  const startedAt = new Date().toISOString();
  let claimQuery = admin.from('documents').update({ ai_extraction_status: 'processing', ai_extraction_data: null, ai_extraction_error: null, ai_extraction_started_at: startedAt, ai_extraction_completed_at: null }).eq('id', doc.id).eq('user_id', auth.user.id);
  if (staleProcessing) {
    claimQuery = claimQuery.eq('ai_extraction_status', 'processing');
    claimQuery = doc.ai_extraction_started_at ? claimQuery.eq('ai_extraction_started_at', doc.ai_extraction_started_at) : claimQuery.is('ai_extraction_started_at', null);
  } else claimQuery = claimQuery.in('ai_extraction_status', ['not_requested', 'failed', 'cancelled']);
  const { data: claim, error: claimError } = await claimQuery.select('id').maybeSingle();
  if (claimError) return respond({ error: 'Extraction could not be started.' }, 500);
  if (!claim) return respond({ status: 'processing' }, 202);
  try {
    // Parsed values carry exact OCR lines as evidence; the shared validator and evidence check still run
    // so the stored draft has exactly the same guarantees the review and confirm steps rely on.
    const validated = enforceEvidence(validateInvoiceExtraction(parseInvoiceText(doc.extracted_text)), doc.extracted_text);
    const { error: saveError } = await admin.from('documents').update({ ai_extraction_status: 'review', ai_extraction_data: validated, ai_extraction_error: null, ai_extraction_completed_at: new Date().toISOString() }).eq('id', doc.id).eq('user_id', auth.user.id).eq('ai_extraction_status', 'processing').eq('ai_extraction_started_at', startedAt);
    if (saveError) throw new Error('The extraction result could not be saved. Retry the request.');
    return respond({ status: 'review', data: validated });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.slice(0, 1000) : 'Invoice extraction failed.';
    await admin.from('documents').update({ ai_extraction_status: 'failed', ai_extraction_error: message, ai_extraction_completed_at: null }).eq('id', doc.id).eq('user_id', auth.user.id).eq('ai_extraction_status', 'processing').eq('ai_extraction_started_at', startedAt);
    return respond({ status: 'failed', error: message }, 500);
  }
});
