import { describe, expect, it } from '@jest/globals';
import { decideExtractionClaim, invoiceExtractionAccessError, productMatchesForExtraction } from '../workflow';

const ownedInvoice = { id: 'doc-a', user_id: 'user-a', document_type: 'invoice', extraction_status: 'complete', extracted_text: 'Invoice content' };

describe('invoice extraction workflow guards', () => {
  it('rejects another user, non-invoice documents, and incomplete OCR', () => {
    expect(invoiceExtractionAccessError(ownedInvoice, 'user-b', 'doc-a')).toBe('Document not found.');
    expect(invoiceExtractionAccessError({ ...ownedInvoice, document_type: 'warranty' }, 'user-a', 'doc-a')).toMatch(/invoices and receipts/);
    expect(invoiceExtractionAccessError({ ...ownedInvoice, extraction_status: 'processing' }, 'user-a', 'doc-a')).toMatch(/Complete OCR/);
    expect(invoiceExtractionAccessError(null, 'user-a', 'doc-a')).toBe('Document not found.');
  });

  it('returns existing drafts without duplicating and permits failed retry', () => {
    expect(decideExtractionClaim('review', null)).toBe('return-existing');
    expect(decideExtractionClaim('confirmed', null)).toBe('return-existing');
    expect(decideExtractionClaim('failed', null)).toBe('claim-fresh');
    expect(decideExtractionClaim('cancelled', null)).toBe('claim-fresh');
  });

  it('prevents concurrent claims but allows reclaiming stale processing', () => {
    const now = Date.parse('2026-12-12T00:10:00Z');
    expect(decideExtractionClaim('processing', '2026-12-12T00:08:00Z', now)).toBe('processing');
    expect(decideExtractionClaim('processing', '2026-12-12T00:04:00Z', now)).toBe('claim-stale');
    expect(decideExtractionClaim('unexpected', null, now)).toBe('conflict');
  });

  it('deduplicates within the source document or by serial number, not by generic model alone', () => {
    const incoming = { document_id: 'doc-a', product_name: 'Camera', brand: 'Acme', model_number: 'M1', serial_number: null };
    expect(productMatchesForExtraction({ ...incoming }, incoming)).toBe(true);
    expect(productMatchesForExtraction({ ...incoming, document_id: 'doc-b' }, incoming)).toBe(false);
    expect(productMatchesForExtraction({ ...incoming, document_id: 'doc-b', serial_number: 'S1' }, { ...incoming, serial_number: 'S1' })).toBe(true);
  });
});
