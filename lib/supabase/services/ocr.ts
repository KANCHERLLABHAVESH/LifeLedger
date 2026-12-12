import { supabase, supabaseConfigError } from '../client';
import { type ServiceResult } from '../errors';
import { canStartOcr, validateOcrRequest } from '@/lib/ocr/validation';
import { getDocument, type DocumentRecord } from './documents';

const failure = <T>(message: string): ServiceResult<T> => ({ data: null, error: message });

/** Calls the authenticated server-side OCR function; provider credentials never enter this client. */
export async function requestDocumentOcr(documentId: string): Promise<ServiceResult<DocumentRecord>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in before extracting document text.');

  const ownedDocument = await getDocument(documentId);
  if (ownedDocument.error || !ownedDocument.data) return failure(ownedDocument.error ?? 'Document not found.');
  const document = ownedDocument.data;
  const valid = validateOcrRequest({ userId: auth.user.id, storagePath: document.storage_path, fileType: document.file_type });
  if (!valid.valid) return failure(valid.error);
  if (!canStartOcr(document.extraction_status, document.extraction_started_at)) {
    return document.extraction_status === 'complete'
      ? { data: document, error: null }
      : failure('Text extraction is already processing. Refresh this document to check its status.');
  }

  const { error: invokeError } = await supabase.functions.invoke('process-document-ocr', { body: { documentId } });
  if (invokeError) return failure(invokeError.message || 'The OCR service could not be reached.');
  return getDocument(documentId);
}
