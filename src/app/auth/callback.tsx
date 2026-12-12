import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/lib/auth/auth-provider';
import { exchangeCallbackCode } from '@/lib/supabase/auth-callback';

type Params = { code?: string; error?: string; error_description?: string };

/**
 * Handles lifeledger://auth/callback deep links: Google OAuth (Android delivers
 * the redirect here as well as to openAuthSessionAsync), email confirmation and
 * password-reset links. The code exchange is shared, so a code is never used twice.
 */
export default function AuthCallbackScreen() {
  const { code, error, error_description: errorDescription } = useLocalSearchParams<Params>();
  const { session } = useAuth();
  const linkError =
    errorDescription ?? error ?? (code ? null : 'This sign-in link is missing its authorization code.');
  const [exchangeError, setExchangeError] = useState<string | null>(null);
  const [destination, setDestination] = useState<'/(app)' | '/(app)/update-password' | null>(null);
  const message = linkError ?? exchangeError;

  useEffect(() => {
    if (linkError || !code) return;
    let active = true;
    exchangeCallbackCode(code).then((result) => {
      if (!active) return;
      if (result.error) setExchangeError(result.error);
      else setDestination(result.isPasswordRecovery ? '/(app)/update-password' : '/(app)');
    });
    return () => {
      active = false;
    };
  }, [code, linkError]);

  // Navigate only once the new session has reached the route guard in _layout.tsx.
  useEffect(() => {
    if (destination && session) router.replace(destination);
  }, [destination, session]);

  return (
    <SafeAreaView style={styles.screen}>
      {message ? (
        <>
          <Text accessibilityRole="alert" style={styles.error}>{message}</Text>
          <Pressable onPress={() => router.replace('/')} style={styles.button}>
            <Text style={styles.buttonText}>Back to LifeLedger</Text>
          </Pressable>
        </>
      ) : (
        <ActivityIndicator />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  error: { color: '#b42318', textAlign: 'center' },
  button: { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 10, backgroundColor: '#176b5b' },
  buttonText: { color: '#fff', fontWeight: '600' },
});
