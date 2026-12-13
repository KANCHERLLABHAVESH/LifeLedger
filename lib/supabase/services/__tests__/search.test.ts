import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { searchLifeLedger } from '../search';

type QueryCall = { table: string; method: string; args: unknown[] };
const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const calls: QueryCall[] = [];
let failures: Record<string, { message: string } | null> = {};
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args) } }));

beforeEach(() => {
  jest.clearAllMocks(); calls.length = 0; failures = {};
  mockGetUser.mockResolvedValue({ data: { user: { id: 'owner-1' } }, error: null });
  mockFrom.mockImplementation((...args: unknown[]) => {
    const table = String(args[0]);
    const query: Record<string, any> = {};
    for (const method of ['select', 'eq', 'neq', 'ilike', 'gt', 'gte', 'lt', 'lte', 'is', 'not', 'order', 'range', 'or']) {
      query[method] = (...methodArgs: unknown[]) => { calls.push({ table, method, args: methodArgs }); return query; };
    }
    query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve({ data: [], error: failures[table] ?? null, count: 0 }).then(resolve, reject);
    return query;
  });
});

describe('unified LifeLedger search service', () => {
  it('searches all three owner-scoped tables and all supported text fields', async () => {
    await expect(searchLifeLedger({ query: 'warranty 42' })).resolves.toMatchObject({ data: {
      documents: { items: [], count: 0 }, products: { items: [], count: 0 }, warranties: { items: [], count: 0 },
    }, error: null });
    for (const table of ['documents', 'products', 'warranties']) expect(calls).toContainEqual({ table, method: 'eq', args: ['user_id', 'owner-1'] });
    expect(calls.find((call) => call.table === 'documents' && call.method === 'or')?.args[0]).toContain('invoice_number.ilike.%warranty 42%');
    expect(calls.find((call) => call.table === 'products' && call.method === 'or')?.args[0]).toContain('serial_number.ilike.%warranty 42%');
    expect(calls.find((call) => call.table === 'warranties' && call.method === 'or')?.args[0]).toContain('provider_name.ilike.%warranty 42%');
    expect(calls.find((call) => call.table === 'warranties' && call.method === 'or')?.args[0]).toContain('matched_product.not.is.null');
    expect(calls.find((call) => call.table === 'warranties' && call.method === 'or' && call.args[1])?.args[1]).toEqual({ referencedTable: 'matched_product' });
  });

  it('combines filters, sorting, and bounded server pagination', async () => {
    await searchLifeLedger({ query: 'coffee', page: 2, pageSize: 200, sort: 'amount', filters: {
      documentType: 'invoice', seller: 'Northstar', purchaseFrom: '2026-01-01', purchaseTo: '2026-01-31', amountMin: '10', amountMax: '500',
    } });
    expect(calls).toContainEqual({ table: 'documents', method: 'eq', args: ['document_type', 'invoice'] });
    expect(calls).toContainEqual({ table: 'documents', method: 'ilike', args: ['seller_name', '%Northstar%'] });
    expect(calls).toContainEqual({ table: 'documents', method: 'gte', args: ['purchase_date', '2026-01-01'] });
    expect(calls).toContainEqual({ table: 'documents', method: 'lte', args: ['total_amount', 500] });
    expect(calls).toContainEqual({ table: 'documents', method: 'order', args: ['total_amount', { ascending: false, nullsFirst: false }] });
    expect(calls).toContainEqual({ table: 'documents', method: 'range', args: [100, 149] });
  });

  it('applies product uncovered and warranty status/linked-product filters on the server', async () => {
    await searchLifeLedger({ filters: { uncoveredOnly: true, warrantyStatus: 'expiring_soon', linkedProduct: 'coffee' } });
    expect(calls).toContainEqual({ table: 'products', method: 'is', args: ['warranties', null] });
    expect(calls).toContainEqual({ table: 'warranties', method: 'ilike', args: ['products.product_name', '%coffee%'] });
    expect(calls.some((call) => call.table === 'warranties' && call.method === 'gte' && call.args[0] === 'expiry_date')).toBe(true);
    expect(calls.some((call) => call.table === 'warranties' && call.method === 'lte' && call.args[0] === 'expiry_date')).toBe(true);
  });

  it('measures warranty status from today in the user time zone', async () => {
    jest.useFakeTimers({ now: new Date('2026-03-01T20:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      await searchLifeLedger({ category: 'warranties', filters: { warrantyStatus: 'expired' } }, { timeZone: 'Asia/Kolkata' });
      expect(calls).toContainEqual({ table: 'warranties', method: 'lt', args: ['expiry_date', '2026-03-02'] });
      calls.length = 0;
      await searchLifeLedger({ category: 'warranties', filters: { warrantyStatus: 'expired' } }, { timeZone: 'America/Los_Angeles' });
      expect(calls).toContainEqual({ table: 'warranties', method: 'lt', args: ['expiry_date', '2026-03-01'] });
    } finally { jest.useRealTimers(); }
  });

  it('does not query records for signed-out users and returns database errors safely', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(searchLifeLedger()).resolves.toMatchObject({ data: null, error: 'Sign in to search your LifeLedger.' });
    expect(mockFrom).not.toHaveBeenCalled();
    failures.documents = { message: 'Search temporarily unavailable.' };
    await expect(searchLifeLedger()).resolves.toMatchObject({ data: null, error: 'Search temporarily unavailable.' });
  });

  it('rejects invalid filters before sending a database query', async () => {
    await expect(searchLifeLedger({ filters: { amountMin: 'not-an-amount' } })).resolves.toMatchObject({ data: null, error: 'Enter a non-negative amount.' });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
