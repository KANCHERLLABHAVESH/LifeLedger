import { describe, expect, it, jest } from '@jest/globals';

import { CHUNK_SIZE, createChunkedSecureStorage } from '../secure-storage';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    api: {
      getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
      setItemAsync: jest.fn(async (key: string, value: string) => {
        if (value.length > 2048) throw new Error('value too large for SecureStore');
        data.set(key, value);
      }),
      deleteItemAsync: jest.fn(async (key: string) => {
        data.delete(key);
      }),
    },
  };
}

describe('createChunkedSecureStorage', () => {
  it('round-trips a session larger than the SecureStore value limit', async () => {
    const { api, data } = memoryStore();
    const storage = createChunkedSecureStorage(api);
    const session = 'x'.repeat(CHUNK_SIZE * 2 + 17);

    await storage.setItem('sb-ref-auth-token', session);

    expect(data.get('sb-ref-auth-token.n')).toBe('3');
    expect(await storage.getItem('sb-ref-auth-token')).toBe(session);
  });

  it('removes stale chunks when a value shrinks', async () => {
    const { api, data } = memoryStore();
    const storage = createChunkedSecureStorage(api);

    await storage.setItem('k', 'a'.repeat(CHUNK_SIZE * 3));
    await storage.setItem('k', 'short');

    expect(await storage.getItem('k')).toBe('short');
    expect(data.has('k.1')).toBe(false);
    expect(data.has('k.2')).toBe(false);
  });

  it('removeItem deletes every chunk', async () => {
    const { api, data } = memoryStore();
    const storage = createChunkedSecureStorage(api);

    await storage.setItem('k', 'b'.repeat(CHUNK_SIZE + 1));
    await storage.removeItem('k');

    expect(data.size).toBe(0);
    expect(await storage.getItem('k')).toBeNull();
  });

  it('returns null when a chunk is missing instead of a corrupt session', async () => {
    const { api, data } = memoryStore();
    const storage = createChunkedSecureStorage(api);

    await storage.setItem('k', 'c'.repeat(CHUNK_SIZE + 1));
    data.delete('k.1');

    expect(await storage.getItem('k')).toBeNull();
  });

  it('reads values written by the earlier unchunked adapter', async () => {
    const { api, data } = memoryStore();
    data.set('legacy', 'old-session');

    expect(await createChunkedSecureStorage(api).getItem('legacy')).toBe('old-session');
  });

  it('sanitises keys SecureStore would reject', async () => {
    const { api, data } = memoryStore();
    await createChunkedSecureStorage(api).setItem('a:b/c', 'v');

    expect(data.get('a_b_c.0')).toBe('v');
  });
});
