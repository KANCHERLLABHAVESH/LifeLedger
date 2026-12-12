import * as SecureStore from 'expo-secure-store';
import type { SupportedStorage } from '@supabase/supabase-js';

/**
 * Supabase session storage backed by the device keystore (Expo SecureStore).
 *
 * SecureStore may reject values larger than ~2 KB, and a Supabase session
 * (access token + refresh token + user) is often bigger. Values are therefore
 * split into chunks: `<key>.n` holds the chunk count and `<key>.0..n-1` the data.
 * Nothing is written to unencrypted storage.
 */
export const CHUNK_SIZE = 1800;

type SecureStoreApi = Pick<typeof SecureStore, 'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'>;

/** SecureStore keys may only contain alphanumerics, ".", "-" and "_". */
function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function createChunkedSecureStorage(store: SecureStoreApi = SecureStore): SupportedStorage {
  async function readCount(base: string): Promise<number> {
    const raw = await store.getItemAsync(`${base}.n`);
    const count = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isFinite(count) && count > 0 ? count : 0;
  }

  async function removeChunks(base: string, from: number, to: number): Promise<void> {
    for (let index = from; index < to; index += 1) {
      await store.deleteItemAsync(`${base}.${index}`);
    }
  }

  return {
    async getItem(key) {
      const base = safeKey(key);
      const count = await readCount(base);
      if (count === 0) {
        // Values written by an earlier, unchunked adapter.
        return store.getItemAsync(base);
      }
      const parts: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const part = await store.getItemAsync(`${base}.${index}`);
        if (part === null) return null; // Partially written value: treat as absent.
        parts.push(part);
      }
      return parts.join('');
    },

    async setItem(key, value) {
      const base = safeKey(key);
      const previousCount = await readCount(base);
      const chunks: string[] = [];
      for (let offset = 0; offset < value.length; offset += CHUNK_SIZE) {
        chunks.push(value.slice(offset, offset + CHUNK_SIZE));
      }
      if (chunks.length === 0) chunks.push('');
      for (let index = 0; index < chunks.length; index += 1) {
        await store.setItemAsync(`${base}.${index}`, chunks[index]);
      }
      await store.setItemAsync(`${base}.n`, String(chunks.length));
      await removeChunks(base, chunks.length, previousCount);
      await store.deleteItemAsync(base);
    },

    async removeItem(key) {
      const base = safeKey(key);
      const count = await readCount(base);
      await removeChunks(base, 0, count);
      await store.deleteItemAsync(`${base}.n`);
      await store.deleteItemAsync(base);
    },
  };
}
