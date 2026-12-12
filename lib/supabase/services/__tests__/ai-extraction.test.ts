import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cancelInvoiceExtraction, confirmInvoiceExtraction, requestInvoiceExtraction } from '../ai-extraction';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockInvoke = jest.fn<(...args: unknown[]) => Promise<any>>();
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, functions: { invoke: (...args: unknown[]) => mockInvoke(...args) } } }));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null });
  mockInvoke.mockResolvedValue({ data: { status: 'review', data: {} }, error: null });
});

describe('AI extraction client service', () => {
  it('requires a session before requesting server processing', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(requestInvoiceExtraction('doc-a')).resolves.toMatchObject({ data: null, error: 'Sign in to process this document.' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
  it('requests extraction by document ID; the server verifies OCR and ownership', async () => {
    await requestInvoiceExtraction('doc-a');
    expect(mockInvoke).toHaveBeenCalledWith('extract-invoice-data', { body: { documentId: 'doc-a' } });
  });
  it('surfaces provider errors and permits an explicit retry request', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { status: 'failed', error: 'Rate limited' }, error: null });
    await expect(requestInvoiceExtraction('doc-a')).resolves.toMatchObject({ data: { status: 'failed', error: 'Rate limited' }, error: null });
    await requestInvoiceExtraction('doc-a');
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });
  it('only sends reviewed values when the user explicitly confirms', async () => {
    const payload = { merchant_name: { value: null, confidence: null, evidence: null }, products: [] } as never;
    await confirmInvoiceExtraction('doc-a', payload);
    expect(mockInvoke).toHaveBeenCalledWith('extract-invoice-data', { body: { documentId: 'doc-a', action: 'confirm', payload } });
  });
  it('supports cancelling a draft without writing product metadata', async () => {
    await cancelInvoiceExtraction('doc-a');
    expect(mockInvoke).toHaveBeenCalledWith('extract-invoice-data', { body: { documentId: 'doc-a', action: 'cancel' } });
  });
});
