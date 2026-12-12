import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { requestDocumentOcr } from '../ocr';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const mockSelect = jest.fn(); const mockEq = jest.fn();
const mockInvoke = jest.fn<(...args: unknown[]) => Promise<any>>();
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args), functions: { invoke: (...args: unknown[]) => mockInvoke(...args) } } }));

const ownerDocument = { id: 'doc-1', user_id: 'user-a', title: 'Receipt', document_type: 'receipt', storage_path: 'user-a/receipt.pdf', file_type: 'application/pdf', seller_name: null, invoice_number: null, purchase_date: null, total_amount: null, notes: null, extraction_status: 'pending', extracted_text: null, extraction_error: null, extraction_started_at: null, extraction_completed_at: null, created_at: '', updated_at: '' };
function setupRows(...rows: unknown[]) {
  let index = 0;
  mockFrom.mockReturnValue({ select: mockSelect }); mockSelect.mockReturnValue({ eq: mockEq });
  mockEq.mockReturnValue({ eq: mockEq, maybeSingle: () => Promise.resolve(rows[Math.min(index++, rows.length - 1)]) });
}

beforeEach(() => { jest.clearAllMocks(); mockGetUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null }); mockInvoke.mockResolvedValue({ data: { status: 'complete' }, error: null }); });

describe('document OCR service', () => {
  it('does not invoke OCR when the requested document is not owned by the caller', async () => {
    setupRows({ data: null, error: null });
    await expect(requestDocumentOcr('doc-foreign')).resolves.toMatchObject({ data: null, error: 'Document not found.' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
  it('prevents duplicate invocation for completed documents', async () => {
    setupRows({ data: { ...ownerDocument, extraction_status: 'complete', extracted_text: 'Saved text' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extracted_text: 'Saved text' }, error: null });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
  it('submits an owned document, then returns its saved OCR result', async () => {
    setupRows({ data: ownerDocument, error: null }, { data: { ...ownerDocument, extraction_status: 'complete', extracted_text: 'Line one\nLine two' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extraction_status: 'complete', extracted_text: 'Line one\nLine two' }, error: null });
    expect(mockInvoke).toHaveBeenCalledWith('process-document-ocr', { body: { documentId: 'doc-1' } });
  });
  it('permits a failed document to retry and returns failure state from the backend', async () => {
    mockInvoke.mockResolvedValue({ data: { status: 'failed' }, error: null });
    setupRows({ data: { ...ownerDocument, extraction_status: 'failed' }, error: null }, { data: { ...ownerDocument, extraction_status: 'failed', extraction_error: 'Provider unavailable' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extraction_status: 'failed', extraction_error: 'Provider unavailable' }, error: null });
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });
  it('returns a useful error when the server function cannot be reached', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function unavailable' } });
    setupRows({ data: ownerDocument, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: 'Function unavailable' });
  });
});
