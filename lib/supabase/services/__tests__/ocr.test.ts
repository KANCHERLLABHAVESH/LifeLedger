import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { requestDocumentOcr } from '../ocr';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const mockSelect = jest.fn(); const mockEq = jest.fn();
const mockInvoke = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockSignedUrl = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockRecognize = jest.fn<(...args: unknown[]) => Promise<string>>();
const mockSupport = jest.fn<(mime: string) => any>();
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args), functions: { invoke: (...args: unknown[]) => mockInvoke(...args) }, storage: { from: () => ({ createSignedUrl: (...args: unknown[]) => mockSignedUrl(...args) }) } } }));
jest.mock('@/lib/ocr/recognize', () => {
  class OcrUserError extends Error {}
  return { OcrUserError, recognizeDocumentText: (...args: unknown[]) => mockRecognize(...args), ocrPlatformSupport: (mime: string) => mockSupport(mime) };
});

const ownerDocument = { id: 'doc-1', user_id: 'user-a', title: 'Receipt', document_type: 'receipt', storage_path: 'user-a/receipt.jpg', file_type: 'image/jpeg', seller_name: null, invoice_number: null, purchase_date: null, total_amount: null, notes: null, extraction_status: 'pending', extracted_text: null, extraction_error: null, extraction_started_at: null, extraction_completed_at: null, created_at: '', updated_at: '' };
function setupRows(...rows: unknown[]) {
  let index = 0;
  mockFrom.mockReturnValue({ select: mockSelect }); mockSelect.mockReturnValue({ eq: mockEq });
  mockEq.mockReturnValue({ eq: mockEq, maybeSingle: () => Promise.resolve(rows[Math.min(index++, rows.length - 1)]) });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null });
  mockInvoke.mockResolvedValue({ data: { status: 'complete' }, error: null });
  mockSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://example.invalid/signed' }, error: null });
  mockRecognize.mockResolvedValue('  Line one  \r\nLine two\u0000 ');
  mockSupport.mockReturnValue({ supported: true });
});

describe('document OCR service', () => {
  it('does not read or submit anything when the document is not owned by the caller', async () => {
    setupRows({ data: null, error: null });
    await expect(requestDocumentOcr('doc-foreign')).resolves.toMatchObject({ data: null, error: 'Document not found.' });
    expect(mockRecognize).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('does not re-run OCR for completed documents', async () => {
    setupRows({ data: { ...ownerDocument, extraction_status: 'complete', extracted_text: 'Saved text' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extracted_text: 'Saved text' }, error: null });
    expect(mockRecognize).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('recognises on the device with a short-lived signed URL and submits only normalised text', async () => {
    setupRows({ data: ownerDocument, error: null }, { data: { ...ownerDocument, extraction_status: 'complete', extracted_text: 'Line one\nLine two' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extraction_status: 'complete', extracted_text: 'Line one\nLine two' }, error: null });
    expect(mockSignedUrl).toHaveBeenCalledWith('user-a/receipt.jpg', 300);
    expect(mockRecognize).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://example.invalid/signed', mimeType: 'image/jpeg' }));
    expect(mockInvoke).toHaveBeenCalledWith('submit-document-ocr', { body: { documentId: 'doc-1', text: 'Line one\nLine two' } });
  });

  it('permits a failed document to retry', async () => {
    setupRows({ data: { ...ownerDocument, extraction_status: 'failed' }, error: null }, { data: { ...ownerDocument, extraction_status: 'complete', extracted_text: 'Line one\nLine two' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: { extraction_status: 'complete' }, error: null });
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it('explains when this platform cannot OCR the file type and submits nothing', async () => {
    mockSupport.mockReturnValue({ supported: false, reason: 'PDF text recognition is available in the LifeLedger web app.' });
    setupRows({ data: { ...ownerDocument, storage_path: 'user-a/r.pdf', file_type: 'application/pdf' }, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: 'PDF text recognition is available in the LifeLedger web app.' });
    expect(mockSignedUrl).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('does not submit when nothing readable was recognised', async () => {
    mockRecognize.mockResolvedValue(' \n\t ');
    setupRows({ data: ownerDocument, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: expect.stringContaining('No readable text') });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('hides unexpected recogniser errors behind a safe message', async () => {
    mockRecognize.mockRejectedValue(new Error('native stack trace with file:///private/path'));
    setupRows({ data: ownerDocument, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: 'Text recognition failed on this device. Try again.' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('returns the server explanation when the text cannot be saved', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: { json: async () => ({ error: 'This document cannot be processed in its current state.' }) } } });
    setupRows({ data: ownerDocument, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: 'This document cannot be processed in its current state.' });
  });

  it('returns a useful error when the server function cannot be reached', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function unavailable' } });
    setupRows({ data: ownerDocument, error: null });
    await expect(requestDocumentOcr('doc-1')).resolves.toMatchObject({ data: null, error: 'Function unavailable' });
  });
});
