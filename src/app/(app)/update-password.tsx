import { router } from 'expo-router';
import { useState } from 'react';
import { AuthScreen, Button, Field, Notice } from '@/src/components/ui';

import { updatePassword } from '@/lib/supabase/auth';
import { showMessage } from '@/lib/platform/feedback';

const MIN_PASSWORD_LENGTH = 8;

export default function UpdatePasswordScreen() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await updatePassword(password);
      if (result.error) {
        setError(result.error);
        return;
      }
      showMessage('LifeLedger', 'Your password has been updated.');
      router.replace('/(app)');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the password. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthScreen title="Set a new password" subtitle={`Use at least ${MIN_PASSWORD_LENGTH} characters. You will stay signed in on this device.`}>
      <Field label="New password" accessibilityLabel="New password" autoComplete="new-password" onChangeText={setPassword} placeholder="New password" secureTextEntry value={password} onSubmitEditing={handleSave} />
      {error ? <Notice tone="danger" message={error} /> : null}
      <Button fullWidth icon="key-outline" label="Save password" busy={busy} onPress={handleSave} />
    </AuthScreen>
  );
}
