import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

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
    <SafeAreaView style={styles.screen}>
      <Text style={styles.title}>Set a new password</Text>
      <TextInput
        accessibilityLabel="New password"
        autoComplete="new-password"
        onChangeText={setPassword}
        placeholder="New password"
        secureTextEntry
        style={styles.input}
        value={password}
      />
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Pressable disabled={busy} onPress={handleSave} style={styles.button}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Save password</Text>}
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 24, gap: 14, backgroundColor: '#f8fafc' },
  title: { fontSize: 24, fontWeight: '700', color: '#102a43' },
  input: { padding: 14, borderWidth: 1, borderColor: '#bcccdc', borderRadius: 10, backgroundColor: '#fff' },
  error: { color: '#b42318' },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#176b5b' },
  buttonText: { color: '#fff', fontWeight: '600' },
});
