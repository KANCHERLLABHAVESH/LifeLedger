import type { SupportedStorage } from '@supabase/supabase-js';

/** Browser persistence for the Supabase SPA session; native platforms use SecureStore instead. */
export const webStorage: SupportedStorage = {
  async getItem(key) {
    if (typeof window === 'undefined') return null;
    try { return window.localStorage.getItem(key); }
    catch { return null; }
  },
  async setItem(key, value) {
    if (typeof window === 'undefined') throw new Error('Browser storage is unavailable.');
    window.localStorage.setItem(key, value);
  },
  async removeItem(key) {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
  },
};
