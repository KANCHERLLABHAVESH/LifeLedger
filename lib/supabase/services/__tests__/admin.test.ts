import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ADMIN_FORBIDDEN_MESSAGE } from '@/lib/admin/model';
import {
  AUDIT_PAGE_SIZE, USER_PAGE_SIZE, getAdminDocumentAnalytics, getAdminOcrAnalytics, getAdminOverview, getAdminSystemActivity, getAdminUser,
  getAdminWarrantyAnalytics, listAdminAuditLog, listAdminUsers,
} from '../admin';

const mockRpc = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { rpc: (...args: unknown[]) => mockRpc(...args), from: (...args: unknown[]) => mockFrom(...args), auth: { getUser: jest.fn() } } }));

beforeEach(() => {
  jest.clearAllMocks();
  mockRpc.mockResolvedValue({ data: {}, error: null });
});

describe('admin data service', () => {
  it('reads admin data only through the server-checked RPCs, never from tables', async () => {
    await getAdminOverview();
    await getAdminDocumentAnalytics(90);
    await getAdminOcrAnalytics();
    await getAdminWarrantyAnalytics();
    await getAdminSystemActivity();
    expect(mockRpc.mock.calls.map((call) => call[0])).toEqual(['admin_get_overview', 'admin_get_document_analytics', 'admin_get_ocr_analytics', 'admin_get_warranty_analytics', 'admin_get_system_activity']);
    expect(mockRpc.mock.calls[1][1]).toEqual({ p_days: 90 });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('never sends a caller identity or role; the server derives it from the session', async () => {
    await listAdminUsers({ search: 'jane', page: 1 });
    await listAdminAuditLog({});
    for (const [, args] of mockRpc.mock.calls) {
      expect(Object.keys(args as object).some((key) => /role|admin|caller|actor|user_id/.test(key))).toBe(false);
    }
  });

  it('pages and trims user searches', async () => {
    await listAdminUsers({ search: '  jane   doe ', page: 3 });
    expect(mockRpc).toHaveBeenCalledWith('admin_list_users', { p_search: 'jane doe', p_limit: USER_PAGE_SIZE, p_offset: 2 * USER_PAGE_SIZE });
    await listAdminUsers({ search: '   ', page: 0 });
    expect(mockRpc).toHaveBeenLastCalledWith('admin_list_users', { p_search: null, p_limit: USER_PAGE_SIZE, p_offset: 0 });
  });

  it('passes audit filters and pages', async () => {
    await listAdminAuditLog({ action: 'admin_view_user', outcome: '', search: 'ops', from: '2026-12-01T00:00:00.000Z', to: null, page: 2 });
    expect(mockRpc).toHaveBeenCalledWith('admin_list_audit_log', { p_action: 'admin_view_user', p_outcome: null, p_search: 'ops', p_from: '2026-12-01T00:00:00.000Z', p_to: null, p_limit: AUDIT_PAGE_SIZE, p_offset: AUDIT_PAGE_SIZE });
  });

  it('rejects malformed user ids before calling the server', async () => {
    await expect(getAdminUser('../../etc')).resolves.toEqual({ data: null, error: 'That user link is not valid.' });
    expect(mockRpc).not.toHaveBeenCalled();
    await getAdminUser('aaaaaaaa-0000-4000-8000-000000000001');
    expect(mockRpc).toHaveBeenCalledWith('admin_get_user', { p_user_id: 'aaaaaaaa-0000-4000-8000-000000000001' });
  });

  it('returns null (not an error) when the user does not exist', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    await expect(getAdminUser('aaaaaaaa-0000-4000-8000-000000000001')).resolves.toEqual({ data: null, error: null });
  });

  it('turns a non-admin rejection into the access-denied message and returns no data', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Administrator access required' } });
    await expect(getAdminOverview()).resolves.toEqual({ data: null, error: ADMIN_FORBIDDEN_MESSAGE });
    await expect(listAdminAuditLog({})).resolves.toEqual({ data: null, error: ADMIN_FORBIDDEN_MESSAGE });
  });

  it('reports network failures without throwing', async () => {
    mockRpc.mockRejectedValue(new Error('Failed to fetch'));
    await expect(getAdminWarrantyAnalytics()).resolves.toMatchObject({ data: null, error: expect.stringMatching(/connection/) });
  });
});
