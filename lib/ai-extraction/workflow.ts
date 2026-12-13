export type ExtractionDocumentAccess = {
  id: string;
  user_id: string;
  document_type: string;
  extraction_status: string;
  extracted_text: string | null;
};

export function invoiceExtractionAccessError(document: ExtractionDocumentAccess | null, userId: string, documentId: string): string | null {
  if (!document || document.id !== documentId || document.user_id !== userId) return 'Document not found.';
  if (!['invoice', 'receipt'].includes(document.document_type)) return 'Invoice extraction is available for invoices and receipts.';
  if (document.extraction_status !== 'complete' || !document.extracted_text?.trim()) return 'Complete OCR before requesting invoice extraction.';
  return null;
}

export type AiExtractionStatus = 'not_requested' | 'processing' | 'review' | 'failed' | 'cancelled' | 'confirmed' | string;
export type ClaimDecision = 'return-existing' | 'processing' | 'claim-fresh' | 'claim-stale' | 'conflict';

export function decideExtractionClaim(status: AiExtractionStatus, startedAt: string | null, now = Date.now()): ClaimDecision {
  if (status === 'review' || status === 'confirmed') return 'return-existing';
  if (status === 'processing') {
    const started = startedAt ? Date.parse(startedAt) : Number.NaN;
    return Number.isFinite(started) && now - started < 5 * 60 * 1000 ? 'processing' : 'claim-stale';
  }
  if (status === 'not_requested' || status === 'failed' || status === 'cancelled') return 'claim-fresh';
  return 'conflict';
}

export function productMatchesForExtraction(existing: { document_id: string | null; product_name: string; brand: string | null; model_number: string | null; serial_number: string | null }, incoming: { document_id: string; product_name: string; brand: string | null; model_number: string | null; serial_number: string | null }): boolean {
  if (incoming.serial_number && existing.serial_number === incoming.serial_number) return true;
  const norm = (value: string | null) => (value ?? '').trim().toLocaleLowerCase('en-US');
  return existing.document_id === incoming.document_id && norm(existing.product_name) === norm(incoming.product_name)
    && norm(existing.brand) === norm(incoming.brand) && norm(existing.model_number) === norm(incoming.model_number);
}

