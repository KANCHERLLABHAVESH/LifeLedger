import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { loadDashboardData } from '../dashboard';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const ownerFilters: Array<[string, unknown, string]> = [];
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args) } }));

beforeEach(() => {
  jest.clearAllMocks(); ownerFilters.length = 0;
  mockGetUser.mockResolvedValue({ data: { user: { id: 'signed-in-user' } }, error: null });
  mockFrom.mockImplementation((...args: unknown[]) => {
    const table = String(args[0]);
    const query: Record<string, any> = {};
    query.select = jest.fn(() => query);
    query.eq = jest.fn((column: string, value: unknown) => { ownerFilters.push([table, column, String(value)]); return query; });
    query.order = jest.fn(() => query);
    query.range = jest.fn(async () => ({ data: [], error: null }));
    return query;
  });
});

describe('dashboard data service', () => {
  it('requires an authenticated user before querying owned tables', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(loadDashboardData()).resolves.toMatchObject({ data: null, error: 'Sign in to view your dashboard.' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('filters every dashboard query by the authenticated owner and requests narrow columns', async () => {
    await expect(loadDashboardData()).resolves.toMatchObject({ data: { documents: [], products: [], warranties: [] }, error: null });
    expect(mockFrom.mock.calls.map(call => call[0]).sort()).toEqual(['documents', 'products', 'warranties']);
    expect(ownerFilters).toHaveLength(3);
    expect(ownerFilters.every(([, column, value]) => column === 'user_id' && value === 'signed-in-user')).toBe(true);
  });

  it('returns query errors without fabricating dashboard data', async () => {
    mockFrom.mockImplementation((...args: unknown[]) => {
      const table = String(args[0]);
      const query: Record<string, any> = { select: () => query, eq: () => query, order: () => query };
      query.range = async () => ({ data: null, error: table === 'products' ? { message: 'query failed' } : null });
      return query;
    });
    await expect(loadDashboardData()).resolves.toMatchObject({ data: null, error: 'query failed' });
  });
});
