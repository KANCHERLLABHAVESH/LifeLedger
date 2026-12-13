import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { AuthScreen, Button, Notice, StateView } from '@/src/components/ui';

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
    <AuthScreen title={message ? 'Link problem' : 'Signing you in'} subtitle={message ? 'This sign-in or recovery link could not be used.' : 'Finishing secure sign-in…'}>
      {message ? (
        <>
          <Notice tone="danger" message={message} />
          <Button fullWidth icon="arrow-back" label="Back to LifeLedger" onPress={() => router.replace('/')} />
        </>
      ) : (
        <StateView compact kind="loading" message="Verifying your link…" />
      )}
    </AuthScreen>
  );
}
