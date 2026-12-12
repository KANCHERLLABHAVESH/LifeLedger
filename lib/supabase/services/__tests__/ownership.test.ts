import { beforeEach, expect, it, jest } from '@jest/globals';
import { createProduct } from '../products';
import { createWarranty } from '../warranties';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const mockSelect = jest.fn<(...args: unknown[]) => unknown>(); const mockEq = jest.fn<(...args: unknown[]) => unknown>(); const mockMaybeSingle = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args) } }));

beforeEach(() => { jest.clearAllMocks(); mockGetUser.mockResolvedValue({ data: { user: { id: 'user-b' } }, error: null }); });

it('rejects linking another user’s document before creating a product', async () => {
  mockFrom.mockReturnValue({ select: mockSelect }); mockSelect.mockReturnValue({ eq: mockEq }); mockEq.mockReturnValue({ eq: mockEq, maybeSingle: mockMaybeSingle }); mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(createProduct({ product_name: 'Camera', document_id: 'user-a-document' })).resolves.toMatchObject({ data: null, error: 'Choose a document that belongs to your account.' });
  expect(mockFrom).toHaveBeenCalledWith('documents');
});

it('rejects a warranty referencing a product outside the authenticated account', async () => {
  mockFrom.mockReturnValue({ select: mockSelect }); mockSelect.mockReturnValue({ eq: mockEq }); mockEq.mockReturnValue({ eq: mockEq, maybeSingle: mockMaybeSingle }); mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(createWarranty({ product_id: 'user-a-product', document_id: null })).resolves.toMatchObject({ data: null, error: 'Choose a product that belongs to your account.' });
  expect(mockFrom).toHaveBeenCalledWith('products');
});
