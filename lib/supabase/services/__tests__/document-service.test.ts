import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createDocumentWithFile, listDocuments } from '../documents';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFrom = jest.fn<(...args: unknown[]) => unknown>();
const mockStorageFrom = jest.fn<(...args: unknown[]) => unknown>();
const mockUpload = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockRemove = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockInsert = jest.fn<(...args: unknown[]) => unknown>();
const mockInsertSelect = jest.fn<(...args: unknown[]) => unknown>();
const mockInsertSingle = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('../../client', () => ({
  supabaseConfigError: null,
  supabase: {
    auth: { getUser: (...args: unknown[]) => mockGetUser(...args) },
    from: (...args: unknown[]) => mockFrom(...args),
    storage: { from: (...args: unknown[]) => mockStorageFrom(...args) },
  },
}));

const user = { id: 'user-a' };
const file = new Uint8Array([0xff, 0xd8, 0xff, 0xdb]).buffer;
const row = {
  id: 'document-a', user_id: 'user-a', title: 'Coffee receipt', document_type: 'receipt', storage_path: 'user-a/123-coffee.jpg', file_type: 'image/jpeg', seller_name: null,
  invoice_number: null, purchase_date: null, total_amount: null, notes: null, extraction_status: 'pending', created_at: '2026-02-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user }, error: null });
  mockUpload.mockResolvedValue({ data: { path: row.storage_path }, error: null });
  mockRemove.mockResolvedValue({ data: [], error: null });
  mockStorageFrom.mockReturnValue({ upload: mockUpload, remove: mockRemove });
  mockInsert.mockReturnValue({ select: mockInsertSelect });
  mockInsertSelect.mockReturnValue({ single: mockInsertSingle });
  mockInsertSingle.mockResolvedValue({ data: row, error: null });
  mockFrom.mockReturnValue({ insert: mockInsert });
});

describe('document service', () => {
  it('rejects list requests when there is no authenticated user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(listDocuments()).resolves.toMatchObject({ data: null, error: 'Sign in to view your documents.' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('uploads privately and creates metadata owned by the authenticated user', async () => {
    const result = await createDocumentWithFile({ title: 'Coffee receipt', document_type: 'receipt' }, file, 'image/jpeg', 'coffee.jpg');
    expect(result).toMatchObject({ data: row, error: null });
    expect(mockStorageFrom).toHaveBeenCalledWith('lifeledger-documents');
    expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^user-a\//), file, { contentType: 'image/jpeg', upsert: false });
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-a', storage_path: expect.stringMatching(/^user-a\//), file_type: 'image/jpeg' }));
  });

  it('does not create metadata when storage upload fails', async () => {
    mockUpload.mockResolvedValue({ data: null, error: { message: 'Storage unavailable' } });
    await expect(createDocumentWithFile({ title: 'Coffee receipt', document_type: 'receipt' }, file, 'image/jpeg', 'coffee.jpg'))
      .resolves.toMatchObject({ data: null, error: 'Storage unavailable' });
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('removes an uploaded object when metadata creation fails', async () => {
    mockInsertSingle.mockResolvedValue({ data: null, error: { message: 'Database unavailable' } });
    await expect(createDocumentWithFile({ title: 'Coffee receipt', document_type: 'receipt' }, file, 'image/jpeg', 'coffee.jpg'))
      .resolves.toMatchObject({ data: null, error: 'Database unavailable' });
    expect(mockRemove).toHaveBeenCalledWith([expect.stringMatching(/^user-a\//)]);
  });
});
