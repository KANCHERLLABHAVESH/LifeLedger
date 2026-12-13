import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { buildPreferenceUpdate, registerDeviceToken, shouldRecordDeviceTimeZone, removeDeviceToken, listNotifications } from '../notifications';

const mockGetUser = jest.fn<(...args: unknown[]) => Promise<any>>();
const mockFrom = jest.fn<(...args: unknown[]) => any>();
const mockRpc = jest.fn<(...args: unknown[]) => Promise<any>>();
const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: { auth: { getUser: (...args: unknown[]) => mockGetUser(...args) }, from: (...args: unknown[]) => mockFrom(...args), rpc: (...args: unknown[]) => mockRpc(...args) } }));

beforeEach(() => {
  jest.clearAllMocks(); calls.length = 0;
  mockGetUser.mockResolvedValue({ data: { user: { id: 'owner-1' } }, error: null });
  mockRpc.mockResolvedValue({ data: null, error: null });
  mockFrom.mockImplementation((...args: unknown[]) => {
    const table = String(args[0]);
    const query: Record<string, any> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'delete', 'update']) query[method] = (...args: unknown[]) => { calls.push({ table, method, args }); return query; };
    query.upsert = (...args: unknown[]) => { calls.push({ table, method: 'upsert', args }); return query; };
    query.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], count: 0, error: null });
    return query;
  });
});

describe('notification data services', () => {
  it('does not query notification data for an unauthenticated user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(listNotifications()).resolves.toMatchObject({ data: null, error: 'Sign in to manage notifications.' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('registers devices through the server-side takeover function, never by writing another user id', async () => {
    await expect(registerDeviceToken('web', '{"endpoint":"https://fcm.googleapis.com/x"}')).resolves.toMatchObject({ data: true, error: null });
    expect(mockRpc).toHaveBeenCalledWith('register_device_token', { p_token: '{"endpoint":"https://fcm.googleapis.com/x"}', p_platform: 'web' });
    expect(calls.filter((call) => call.table === 'device_tokens')).toEqual([]);
  });

  it('reports a registration failure from the server', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Invalid device token' } });
    await expect(registerDeviceToken('android', ' ')).resolves.toMatchObject({ data: null, error: 'Invalid device token' });
  });

  it('lists and counts only delivered reminders, never scheduled or failed server state', async () => {
    await listNotifications();
    expect(calls).toContainEqual({ table: 'notification_logs', method: 'eq', args: ['status', 'sent'] });
  });

  it('removes a device subscription through the authenticated ownership function', async () => {
    await expect(removeDeviceToken('expo-token')).resolves.toMatchObject({ data: true, error: null });
    expect(mockRpc).toHaveBeenCalledWith('remove_device_token', { p_token: 'expo-token' });
    expect(calls.filter((call) => call.table === 'device_tokens')).toEqual([]);
  });
});

describe('notification preference updates', () => {
  it('always keeps in-app history and sends an explicit time zone unchanged', () => {
    expect(buildPreferenceUpdate({ notification_channels: ['web_push'] })).toEqual({ notification_channels: ['in_app', 'web_push'] });
    expect(buildPreferenceUpdate({ timezone: 'Europe/London' })).toEqual({ timezone: 'Europe/London' });
    expect(buildPreferenceUpdate({ timezone: 'Not/AZone' })).toEqual({});
  });

  it('records the device time zone only while none is saved, never over a manual choice', () => {
    expect(shouldRecordDeviceTimeZone({ enabled: true }, null, 'Asia/Kolkata')).toBe(true);
    expect(shouldRecordDeviceTimeZone({ enabled: true }, 'Europe/London', 'Asia/Kolkata')).toBe(false);
    expect(shouldRecordDeviceTimeZone({ timezone: 'UTC' }, null, 'Asia/Kolkata')).toBe(false);
    expect(shouldRecordDeviceTimeZone({ enabled: true }, null, 'Not/AZone')).toBe(false);
  });
});
