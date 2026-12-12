import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import type { Database } from './database.types';
import { createChunkedSecureStorage } from './secure-storage';
import { webStorage } from './web-storage';
import { publicEnvironment, publicEnvironmentError } from '@/lib/config/public-environment';

// Only the publishable key belongs in the app. Secret / service-role keys must never be bundled.
export const supabaseConfigError = publicEnvironmentError;
if (!publicEnvironment) throw new Error(publicEnvironmentError ?? 'Supabase public configuration is unavailable.');

export const supabase = createClient<Database>(publicEnvironment.supabaseUrl, publicEnvironment.supabasePublishableKey, {
  auth: {
    storage: Platform.OS === 'web' ? webStorage : createChunkedSecureStorage(),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

// Refresh tokens only while the app is in the foreground (Supabase React Native guidance).
if (Platform.OS !== 'web' && !supabaseConfigError) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
