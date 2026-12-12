import { describe, expect, it } from '@jest/globals';

import { filterDocuments, getDocumentListState } from '../list-model';
import type { DocumentRecord } from '../../supabase/services/documents';

const documents: DocumentRecord[] = [
  { id: 'one', user_id: 'user-a', title: 'Coffee machine', document_type: 'receipt', storage_path: 'user-a/one.pdf', file_type: 'application/pdf', seller_name: 'Northstar Home', invoice_number: null, purchase_date: '2026-02-01', total_amount: 120, notes: 'Extended protection', extraction_status: 'pending', extracted_text: null, extraction_error: null, extraction_started_at: null, extraction_completed_at: null, ai_extraction_status: 'not_requested', ai_extraction_data: null, ai_extraction_error: null, ai_extraction_started_at: null, ai_extraction_completed_at: null, ai_extraction_confirmed_at: null, created_at: '2026-02-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' },
  { id: 'two', user_id: 'user-a', title: 'Desk lamp', document_type: 'invoice', storage_path: 'user-a/two.jpg', file_type: 'image/jpeg', seller_name: 'Bright House', invoice_number: null, purchase_date: null, total_amount: null, notes: null, extraction_status: 'pending', extracted_text: null, extraction_error: null, extraction_started_at: null, extraction_completed_at: null, ai_extraction_status: 'not_requested', ai_extraction_data: null, ai_extraction_error: null, ai_extraction_started_at: null, ai_extraction_completed_at: null, ai_extraction_confirmed_at: null, created_at: '2026-02-02T00:00:00Z', updated_at: '2026-02-02T00:00:00Z' },
];

describe('document list model', () => {
  it('searches title, merchant and notes without case sensitivity', () => {
    expect(filterDocuments(documents, 'NORTHSTAR', 'all').map((item) => item.id)).toEqual(['one']);
    expect(filterDocuments(documents, 'protection', 'all').map((item) => item.id)).toEqual(['one']);
  });

  it('filters by category and combines the category with search', () => {
    expect(filterDocuments(documents, '', 'invoice').map((item) => item.id)).toEqual(['two']);
    expect(filterDocuments(documents, 'coffee', 'invoice')).toEqual([]);
  });

  it.each([
    [true, null, [], [], 'loading'],
    [false, 'network issue', [], [], 'error'],
    [false, null, [], [], 'empty'],
    [false, null, documents, [], 'no-results'],
    [false, null, documents, documents, 'ready'],
  ] as const)('derives list state %s/%s as %s', (loading, error, all, visible, expected) => {
    expect(getDocumentListState(loading, error, [...all], [...visible])).toBe(expected);
  });
});
