import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import * as rolesService from '../roles';
import { getMyRole, toAppRole } from '../roles';

type Any = any;
const mockGetUser = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockRpc = jest.fn<(...args: unknown[]) => Promise<Any>>();

jest.mock('../../client', () => ({
  supabaseConfigError: null,
  supabase: { auth: { getUser: (...a: unknown[]) => mockGetUser(...a) }, rpc: (...a: unknown[]) => mockRpc(...a) },
}));

beforeEach(() => {
  mockGetUser.mockReset();
  mockRpc.mockReset();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
});

describe('roles service', () => {
  it('maps only the exact string admin to admin', () => {
    expect(toAppRole('admin')).toBe('admin');
    for (const value of ['user', 'Admin', 'ADMIN', ' admin', null, undefined, true, 1, { role: 'admin' }]) expect(toAppRole(value)).toBe('user');
  });

  it('returns admin from the server function', async () => {
    mockRpc.mockResolvedValue({ data: 'admin', error: null });
    expect(await getMyRole()).toEqual({ data: 'admin', error: null });
    expect(mockRpc).toHaveBeenCalledWith('get_my_role');
  });

  it('fails closed to user on errors, missing migration or no session', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'function public.get_my_role() does not exist' } });
    expect(await getMyRole()).toEqual({ data: 'user', error: null });
    mockRpc.mockResolvedValue({ data: 'superuser', error: null });
    expect(await getMyRole()).toEqual({ data: 'user', error: null });
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    mockRpc.mockClear();
    expect(await getMyRole()).toEqual({ data: 'user', error: null });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('exposes no way to set a role', () => {
    expect(Object.keys(rolesService).sort()).toEqual(['getMyRole', 'toAppRole']);
  });
});
