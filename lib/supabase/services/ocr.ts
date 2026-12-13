import { supabase, supabaseConfigError } from '../client';
import { type ServiceResult } from '../errors';
import { canStartOcr, validateOcrRequest } from '@/lib/ocr/validation';
import { normalizeOcrText, MAX_OCR_TEXT_LENGTH } from '@/lib/ocr/submission';
import { OcrUserError, ocrPlatformSupport, recognizeDocumentText } from '@/lib/ocr/recognize';
import type { OcrPlatformSupport, OcrProgress } from '@/lib/ocr/engine-types';
import { createDocumentSignedUrl, getDocument, type DocumentRecord } from './documents';

const failure = <T>(message: string): ServiceResult<T> => ({ data: null, error: message });
/** Long enough for a slow mobile download plus recognition; the URL is never stored or shared. */
const SIGNED_URL_SECONDS = 300;

export function documentOcrSupport(fileType: string): OcrPlatformSupport {
  return ocrPlatformSupport(fileType);
}

async function functionError(error: unknown, fallback: string): Promise<string> {
  const context = (error as { context?: { json?: () => Promise<{ error?: string; message?: string }> } }).context;
  try {
    const body = await context?.json?.();
    if (body?.error) return body.error;
    if (body?.message) return body.message;
  } catch { /* fall back to the SDK message */ }
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : fallback;
}

/**
 * Recognises the document's text on this device (ML Kit on Android/iOS, Tesseract.js/PDF.js on web)
 * and saves it through the authenticated `submit-document-ocr` function. The file is read through a
 * short-lived signed URL; it is never sent to an OCR service. No paid or external OCR API is used.
 */
export async function requestDocumentOcr(documentId: string, onProgress?: OcrProgress): Promise<ServiceResult<DocumentRecord>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in before extracting document text.');

  const ownedDocument = await getDocument(documentId);
  if (ownedDocument.error || !ownedDocument.data) return failure(ownedDocument.error ?? 'Document not found.');
  const document = ownedDocument.data;
  const valid = validateOcrRequest({ userId: auth.user.id, storagePath: document.storage_path, fileType: document.file_type });
  if (!valid.valid) return failure(valid.error);
  const support = ocrPlatformSupport(document.file_type);
  if (!support.supported) return failure(support.reason);
  if (!canStartOcr(document.extraction_status, document.extraction_started_at)) {
    return document.extraction_status === 'complete'
      ? { data: document, error: null }
      : failure('Text extraction is already processing. Refresh this document to check its status.');
  }

  const signed = await createDocumentSignedUrl(document.storage_path, SIGNED_URL_SECONDS);
  if (signed.error !== null || !signed.data) return failure(signed.error ?? 'The private file could not be opened.');

  let recognized: string;
  try {
    recognized = await recognizeDocumentText({ url: signed.data, mimeType: document.file_type, onProgress });
  } catch (cause) {
    return failure(cause instanceof OcrUserError ? cause.message : 'Text recognition failed on this device. Try again.');
  }
  const text = normalizeOcrText(recognized);
  if (!text) return failure('No readable text was found in this document. Try a clearer, well-lit image.');
  if (text.length > MAX_OCR_TEXT_LENGTH) return failure('The recognised text is too large to store.');

  onProgress?.('Saving recognised text…');
  const { error: invokeError } = await supabase.functions.invoke('submit-document-ocr', { body: { documentId, text } });
  if (invokeError) return failure(await functionError(invokeError, 'The recognised text could not be saved.'));
  return getDocument(documentId);
}
