import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { requestPasswordReset, signInWithGoogle, signInWithPassword, signUp } from '@/lib/supabase/auth';
import { supabaseConfigError } from '@/lib/supabase/client';
import { showMessage } from '@/lib/platform/feedback';

export default function SignInScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(supabaseConfigError);

  async function perform(action: () => Promise<{ error: string | null; cancelled?: boolean }>, successMessage?: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      // A user closing the Google sheet is not an error; leave the form as it was.
      if (result.cancelled) return;
      if (result.error) setError(result.error);
      else if (successMessage) showMessage('LifeLedger', successMessage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.');
    } finally { setBusy(false); }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.title}>LifeLedger</Text>
        <Text style={styles.subtitle}>{registering ? 'Create your account' : 'Sign in to your account'}</Text>
        {registering && <TextInput accessibilityLabel="Full name" autoCapitalize="words" onChangeText={setFullName} placeholder="Full name" style={styles.input} value={fullName} />}
        <TextInput accessibilityLabel="Email" autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="Email" style={styles.input} value={email} />
        <TextInput accessibilityLabel="Password" autoComplete={registering ? 'new-password' : 'current-password'} onChangeText={setPassword} placeholder="Password" secureTextEntry style={styles.input} value={password} />
        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable disabled={busy || Boolean(supabaseConfigError)} onPress={() => perform(() => registering ? signUp(email.trim(), password, fullName.trim() || undefined) : signInWithPassword(email.trim(), password), registering ? 'Check your email to confirm your account.' : undefined)} style={styles.primary}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{registering ? 'Create account' : 'Sign in'}</Text>}
        </Pressable>
        {!registering && <Pressable disabled={busy || !email.trim() || Boolean(supabaseConfigError)} onPress={() => perform(() => requestPasswordReset(email.trim()), 'Password reset instructions sent if this email is registered.')}><Text style={styles.link}>Forgot password?</Text></Pressable>}
        <Pressable disabled={busy || Boolean(supabaseConfigError)} onPress={() => perform(signInWithGoogle)} style={styles.secondary}><Text>Continue with Google</Text></Pressable>
        <Pressable disabled={busy} onPress={() => { setError(null); setRegistering(!registering); }}><Text style={styles.link}>{registering ? 'Already have an account? Sign in' : 'Create an account'}</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#f8fafc' },
  content: { gap: 14, width: '100%', maxWidth: 440, alignSelf: 'center' },
  title: { fontSize: 32, fontWeight: '700', color: '#102a43' },
  subtitle: { fontSize: 18, marginBottom: 10, color: '#486581' },
  input: { padding: 14, borderWidth: 1, borderColor: '#bcccdc', borderRadius: 10, backgroundColor: '#fff' },
  error: { color: '#b42318' },
  primary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#176b5b' },
  primaryText: { color: '#fff', fontWeight: '600' },
  secondary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: '#bcccdc', backgroundColor: '#fff' },
  link: { textAlign: 'center', color: '#176b5b', paddingVertical: 8 },
});
