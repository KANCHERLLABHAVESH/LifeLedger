/**
 * Rules for saving OCR text that was recognised on the user's device (ML Kit on Android/iOS,
 * Tesseract.js/PDF.js in the browser). Shared by the app and the `submit-document-ocr` Edge Function,
 * so it must stay dependency-free.
 *
 * The OCR columns stay server-owned: clients have no UPDATE grant on them, so the text is submitted to the
 * Edge Function, which re-checks ownership, file type and status before writing with the service role.
 */
export const MAX_OCR_TEXT_LENGTH = 1_000_000;
export const OCR_PROCESSING_STALE_MS = 5 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Normalises recognised text for storage: unified newlines, no control characters, no trailing spaces,
 * at most two consecutive blank lines. Returns null when nothing readable remains.
 */
export function normalizeOcrText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .split('\n')
    .map(line => line.replace(/[ \t ]+$/g, ''))
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : null;
}

export type OcrSubmission = { documentId: string; text: string };
export type OcrSubmissionCheck = { ok: true; value: OcrSubmission } | { ok: false; status: 400 | 413 | 422; error: string };

export function validateOcrSubmission(body: unknown): OcrSubmissionCheck {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, status: 400, error: 'A valid JSON request is required.' };
  const { documentId, text } = body as Record<string, unknown>;
  if (typeof documentId !== 'string' || !UUID.test(documentId)) return { ok: false, status: 400, error: 'A valid document ID is required.' };
  if (typeof text !== 'string') return { ok: false, status: 400, error: 'Recognised text is required.' };
  if (text.length > MAX_OCR_TEXT_LENGTH * 2) return { ok: false, status: 413, error: 'The recognised text is too large to store.' };
  const normalized = normalizeOcrText(text);
  if (!normalized) return { ok: false, status: 422, error: 'No readable text was found in this document.' };
  if (normalized.length > MAX_OCR_TEXT_LENGTH) return { ok: false, status: 413, error: 'The recognised text is too large to store.' };
  return { ok: true, value: { documentId, text: normalized } };
}

export type OcrSubmissionDecision = 'accept' | 'accept-stale' | 'already-complete' | 'busy' | 'conflict';

/** Whether a document in this state may receive OCR text. Completed text is never overwritten. */
export function decideOcrSubmission(status: string, startedAt: string | null, now = Date.now()): OcrSubmissionDecision {
  if (status === 'complete') return 'already-complete';
  if (status === 'pending' || status === 'failed' || status === 'not_requested') return 'accept';
  if (status === 'processing') {
    // Only rows left in "processing" by the retired server-side OCR flow can be in this state.
    const started = startedAt ? Date.parse(startedAt) : Number.NaN;
    return Number.isFinite(started) && now - started < OCR_PROCESSING_STALE_MS ? 'busy' : 'accept-stale';
  }
  return 'conflict';
}
