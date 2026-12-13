import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  buildProfileUpdate, changePassword, getAccountProfile, getAccountStats, getAvatarDisplayUrl, removeAvatar, requestAccountDeletion,
  requestEmailChange, signOutOtherSessions, updateProfile, uploadAvatar, validateAvatarFile,
} from '../profile';

const USER = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockUpdateUser = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockSignIn = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockSignOut = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockRpc = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockInvoke = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockUpload = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockRemove = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockSigned = jest.fn<(...args: unknown[]) => Promise<Any>>();
const mockCalls: Array<{ table: string; method: string; args: unknown[] }> = [];
let mockResults: Record<string, Any> = {};

jest.mock('../../client', () => ({
  supabaseConfigError: null,
  supabase: {
    auth: {
      getUser: (...a: unknown[]) => mockGetUser(...a), updateUser: (...a: unknown[]) => mockUpdateUser(...a),
      signInWithPassword: (...a: unknown[]) => mockSignIn(...a), signOut: (...a: unknown[]) => mockSignOut(...a),
    },
    from: (table: string) => {
      const query: Record<string, Any> = {};
      let terminal = 'list';
      for (const method of ['select', 'eq', 'update', 'insert', 'delete']) query[method] = (...args: unknown[]) => { mockCalls.push({ table, method, args }); if (method === 'update') terminal = 'update'; return query; };
      const finish = (kind: string) => Promise.resolve(mockResults[`${table}.${terminal === 'update' ? 'update' : kind}`] ?? { data: null, count: 0, error: null });
      query.maybeSingle = () => finish('maybeSingle');
      query.single = () => finish('single');
      query.then = (resolve: (value: unknown) => unknown) => finish('list').then(resolve);
      return query;
    },
    rpc: (...a: unknown[]) => mockRpc(...a),
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    storage: { from: () => ({ upload: (...a: unknown[]) => mockUpload(...a), remove: (...a: unknown[]) => mockRemove(...a), createSignedUrl: (...a: unknown[]) => mockSigned(...a) }) },
  },
}));
jest.mock('../../auth-callback', () => ({ getAuthCallbackUrl: () => 'lifeledger://auth/callback' }));

const profileRow = (overrides: Record<string, unknown> = {}) => ({ id: USER, email: 'me@example.com', full_name: 'Me', avatar_url: null, preferred_currency: null, date_format: 'system', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...overrides });
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).buffer;

beforeEach(() => {
  jest.clearAllMocks(); mockCalls.length = 0; mockResults = {};
  mockGetUser.mockResolvedValue({ data: { user: { id: USER, email: 'me@example.com', created_at: '2026-01-01T00:00:00Z', app_metadata: { providers: ['email'] } } }, error: null });
  mockUpdateUser.mockResolvedValue({ data: {}, error: null });
  mockSignIn.mockResolvedValue({ data: {}, error: null });
  mockSignOut.mockResolvedValue({ error: null });
  mockRpc.mockResolvedValue({ data: [{ object_count: 3, total_bytes: 4096 }], error: null });
  mockInvoke.mockResolvedValue({ data: { deleted: true }, error: null });
  mockUpload.mockResolvedValue({ data: {}, error: null });
  mockRemove.mockResolvedValue({ data: [], error: null });
  mockSigned.mockResolvedValue({ data: { signedUrl: 'https://signed.example/x' }, error: null });
});

describe('profile load and update', () => {
  it('loads only the signed-in user profile and reports password sign-in', async () => {
    mockResults['profiles.maybeSingle'] = { data: profileRow(), error: null };
    const result = await getAccountProfile();
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ userId: USER, email: 'me@example.com', hasPassword: true, profile: { date_format: 'system' } });
    expect(mockCalls).toContainEqual({ table: 'profiles', method: 'eq', args: ['id', USER] });
  });

  it('falls back to defaults before the profile-settings migration is applied', async () => {
    mockResults['profiles.maybeSingle'] = { data: { id: USER, email: 'me@example.com', full_name: null, avatar_url: null }, error: null };
    mockGetUser.mockResolvedValue({ data: { user: { id: USER, email: 'me@example.com', app_metadata: { provider: 'google' } } }, error: null });
    const result = await getAccountProfile();
    expect(result.data).toMatchObject({ hasPassword: false, profile: { preferred_currency: null, date_format: 'system' } });
  });

  it('does not query anything for a signed-out user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(getAccountProfile()).resolves.toMatchObject({ data: null, error: 'Sign in to manage your account.' });
    expect(mockCalls).toEqual([]);
  });

  it('builds only whitelisted, validated profile changes', () => {
    expect(buildProfileUpdate({ full_name: '  New  Name ', preferred_currency: 'EUR', date_format: 'yyyy-mm-dd' })).toEqual({ update: { full_name: 'New Name', preferred_currency: 'EUR', date_format: 'yyyy-mm-dd' }, error: null });
    expect(buildProfileUpdate({ preferred_currency: null })).toEqual({ update: { preferred_currency: null }, error: null });
    expect(buildProfileUpdate({ preferred_currency: 'euro' }).error).toMatch(/currency/);
    expect(buildProfileUpdate({ date_format: 'dd.mm.yy' as never }).error).toMatch(/date format/);
    expect(buildProfileUpdate({}).error).toMatch(/no changes/);
    const sneaky = buildProfileUpdate({ full_name: 'Me', id: OTHER, email: 'x@y.z' } as never);
    expect(sneaky.update).toEqual({ full_name: 'Me' });
  });

  it('updates only the owner row', async () => {
    mockResults['profiles.update'] = { data: profileRow({ full_name: 'Renamed' }), error: null };
    const result = await updateProfile({ full_name: 'Renamed' });
    expect(result.data?.full_name).toBe('Renamed');
    expect(mockCalls).toContainEqual({ table: 'profiles', method: 'update', args: [{ full_name: 'Renamed' }] });
    expect(mockCalls).toContainEqual({ table: 'profiles', method: 'eq', args: ['id', USER] });
  });

  it('explains a missing migration instead of showing a raw column error', async () => {
    mockResults['profiles.update'] = { data: null, error: { message: 'column "date_format" of relation "profiles" does not exist' } };
    await expect(updateProfile({ date_format: 'dd/mm/yyyy' })).resolves.toMatchObject({ error: expect.stringContaining('20261212000900') });
  });
});

describe('avatar', () => {
  it('rejects unsupported, oversized, empty and disguised files before uploading', () => {
    expect(validateAvatarFile(jpeg(), 'image/gif')).toMatch(/JPEG, PNG or WebP/);
    expect(validateAvatarFile(new ArrayBuffer(0), 'image/jpeg')).toMatch(/empty/);
    expect(validateAvatarFile(new ArrayBuffer(5 * 1024 * 1024 + 1), 'image/jpeg')).toMatch(/5 MB/);
    expect(validateAvatarFile(new TextEncoder().encode('<svg/>').buffer as ArrayBuffer, 'image/png')).toMatch(/do not match/);
    expect(validateAvatarFile(jpeg(), 'image/jpeg')).toBeNull();
  });

  it('uploads into the owner folder without overwriting and removes the previous own avatar', async () => {
    mockResults['profiles.maybeSingle'] = { data: { avatar_url: `${USER}/profile/avatar-1.jpg` }, error: null };
    mockResults['profiles.update'] = { data: profileRow({ avatar_url: `${USER}/profile/avatar-2.jpg` }), error: null };
    const result = await uploadAvatar(jpeg(), 'image/jpeg');
    expect(result.error).toBeNull();
    const [path, , options] = mockUpload.mock.calls[0] as [string, unknown, Any];
    expect(path).toMatch(new RegExp(`^${USER}/profile/avatar-\\d+\\.jpg$`));
    expect(options).toMatchObject({ contentType: 'image/jpeg', upsert: false });
    expect(mockRemove).toHaveBeenCalledWith([`${USER}/profile/avatar-1.jpg`]);
  });

  it('never deletes an avatar path outside the owner folder', async () => {
    mockResults['profiles.maybeSingle'] = { data: { avatar_url: `${OTHER}/profile/avatar-1.jpg` }, error: null };
    mockResults['profiles.update'] = { data: profileRow({ avatar_url: null }), error: null };
    await removeAvatar();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('rolls back the uploaded file when the profile update fails', async () => {
    mockResults['profiles.update'] = { data: null, error: { message: 'denied' } };
    const result = await uploadAvatar(jpeg(), 'image/jpeg');
    expect(result.error).toBe('denied');
    expect(mockRemove).toHaveBeenCalledWith([(mockUpload.mock.calls[0] as [string])[0]]);
  });

  it('signs only own private avatar paths and passes external URLs through', async () => {
    await expect(getAvatarDisplayUrl('https://lh3.googleusercontent.com/a')).resolves.toEqual({ data: 'https://lh3.googleusercontent.com/a', error: null });
    await expect(getAvatarDisplayUrl(`${USER}/profile/avatar-1.jpg`)).resolves.toEqual({ data: 'https://signed.example/x', error: null });
    await expect(getAvatarDisplayUrl(`${OTHER}/profile/avatar-1.jpg`)).resolves.toEqual({ data: null, error: null });
    expect(mockSigned).toHaveBeenCalledTimes(1);
  });
});

describe('email and password flows', () => {
  it('requests an email change through Supabase confirmation with the app callback', async () => {
    await expect(requestEmailChange(' New@Example.com ', 'me@example.com')).resolves.toEqual({ data: 'new@example.com', error: null });
    expect(mockUpdateUser).toHaveBeenCalledWith({ email: 'new@example.com' }, { emailRedirectTo: 'lifeledger://auth/callback' });
  });

  it('does not call Supabase for an invalid or unchanged email', async () => {
    await expect(requestEmailChange('me@example.com', 'me@example.com')).resolves.toMatchObject({ error: expect.stringMatching(/already/) });
    await expect(requestEmailChange('nope', 'me@example.com')).resolves.toMatchObject({ error: expect.stringMatching(/valid/) });
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('re-verifies the current password before changing it', async () => {
    await expect(changePassword('oldpassword', 'newpassword1', 'newpassword1')).resolves.toEqual({ data: true, error: null });
    expect(mockSignIn).toHaveBeenCalledWith({ email: 'me@example.com', password: 'oldpassword' });
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'newpassword1' });
  });

  it('refuses the change when the current password is wrong', async () => {
    mockSignIn.mockResolvedValue({ data: {}, error: { message: 'Invalid login credentials' } });
    await expect(changePassword('wrongpass', 'newpassword1', 'newpassword1')).resolves.toMatchObject({ error: 'Your current password is incorrect.' });
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('signs out other sessions with the supported "others" scope', async () => {
    await expect(signOutOtherSessions()).resolves.toEqual({ data: true, error: null });
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'others' });
  });
});

describe('storage info', () => {
  it('counts only the owner records and reports real storage usage', async () => {
    mockResults['documents.list'] = { data: null, count: 4, error: null };
    mockResults['products.list'] = { data: null, count: 2, error: null };
    mockResults['warranties.list'] = { data: null, count: 1, error: null };
    const result = await getAccountStats();
    expect(result.data).toEqual({ documents: 4, products: 2, warranties: 1, storage: { objectCount: 3, totalBytes: 4096 }, storageUnavailableReason: null });
    for (const table of ['documents', 'products', 'warranties']) expect(mockCalls).toContainEqual({ table, method: 'eq', args: ['user_id', USER] });
    expect(mockRpc).toHaveBeenCalledWith('get_my_storage_usage');
  });

  it('reports storage as unavailable instead of estimating when the function is missing', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.get_my_storage_usage' } });
    const result = await getAccountStats();
    expect(result.data?.storage).toBeNull();
    expect(result.data?.storageUnavailableReason).toMatch(/20261212000900/);
  });
});

describe('account deletion', () => {
  it('refuses without the exact confirmation phrase and never mockCalls the server', async () => {
    await expect(requestAccountDeletion('delete')).resolves.toMatchObject({ error: 'Type DELETE to confirm.' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('delegates deletion to the server function and clears the local session', async () => {
    await expect(requestAccountDeletion('DELETE')).resolves.toEqual({ data: true, error: null });
    expect(mockInvoke).toHaveBeenCalledWith('delete-account', { body: { confirmation: 'DELETE' } });
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockCalls.filter((call) => call.method === 'delete')).toEqual([]);
  });

  it('reports an undeployed function without signing out', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Function not found', context: { status: 404 } } });
    await expect(requestAccountDeletion('DELETE')).resolves.toMatchObject({ error: expect.stringMatching(/not been deployed/) });
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('does not sign out when the server did not confirm deletion', async () => {
    mockInvoke.mockResolvedValue({ data: { deleted: false }, error: null });
    await expect(requestAccountDeletion('DELETE')).resolves.toMatchObject({ data: null });
    expect(mockSignOut).not.toHaveBeenCalled();
  });
});
