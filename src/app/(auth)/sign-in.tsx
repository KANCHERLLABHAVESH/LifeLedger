import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthScreen, Button, Field, Icon, Notice } from '@/src/components/ui';
import { requestPasswordReset, signInWithGoogle, signInWithPassword, signUp } from '@/lib/supabase/auth';
import { supabaseConfigError } from '@/lib/supabase/client';
import { showMessage } from '@/lib/platform/feedback';
import { useAppTheme } from '@/lib/settings/theme';
import { elevation, radius, space, type, webTransition } from '@/lib/ui/tokens';

type Mode = 'sign-in' | 'register' | 'reset';
const COPY: Record<Mode, { title: string; subtitle: string }> = {
  'sign-in': { title: 'Welcome back', subtitle: 'Sign in to your account.' },
  register: { title: 'Create your account', subtitle: 'Keep documents, products and warranties in one private place.' },
  reset: { title: 'Reset your password', subtitle: 'Enter your account email and we will send reset instructions.' },
};

export default function SignInScreen() {
  const { colors } = useAppTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [mode, setMode] = useState<Mode>('sign-in');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(supabaseConfigError);
  const registering = mode === 'register';
  const configBlocked = Boolean(supabaseConfigError);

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
  function switchMode(next: Mode) { setError(supabaseConfigError); setMode(next); }
  const submit = () => {
    if (mode === 'reset') { void perform(() => requestPasswordReset(email.trim()), 'Password reset instructions sent if this email is registered.'); return; }
    void perform(() => registering ? signUp(email.trim(), password, fullName.trim() || undefined) : signInWithPassword(email.trim(), password), registering ? 'Check your email to confirm your account.' : undefined);
  };

  return (
    <AuthScreen title={COPY[mode].title} subtitle={COPY[mode].subtitle}>
      {mode !== 'reset' ? <View accessibilityRole="tablist" style={[styles.segment, { backgroundColor: colors.surfaceMuted }]}>
        {(['sign-in', 'register'] as const).map((value) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: mode === value }} disabled={busy} onPress={() => switchMode(value)}
          style={[styles.segmentItem, webTransition, mode === value && [{ backgroundColor: colors.surface }, elevation(colors, 1)]]}>
          <Text style={[type.label, { color: mode === value ? colors.text : colors.textMuted }]}>{value === 'sign-in' ? 'Sign in' : 'Create account'}</Text>
        </Pressable>)}
      </View> : null}

      {registering ? <Field label="Full name" accessibilityLabel="Full name" autoCapitalize="words" autoComplete="name" onChangeText={setFullName} placeholder="Your name" value={fullName} /> : null}
      <Field label="Email" accessibilityLabel="Email" autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="you@example.com" value={email} onSubmitEditing={mode === 'reset' ? submit : undefined} />
      {mode !== 'reset' ? <Field label="Password" accessibilityLabel="Password" autoComplete={registering ? 'new-password' : 'current-password'} onChangeText={setPassword} placeholder="Password" secureTextEntry value={password} onSubmitEditing={submit} /> : null}
      {!registering && mode === 'sign-in' ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => switchMode('reset')} style={styles.forgot}><Text style={[type.caption, { color: colors.primary, fontWeight: '700' }]}>Forgot password?</Text></Pressable> : null}

      {error ? <View style={styles.notice}><Notice tone="danger" message={error} /></View> : null}

      <Button style={styles.primary} fullWidth icon={mode === 'reset' ? 'mail-outline' : registering ? 'person-add-outline' : 'log-in-outline'}
        label={mode === 'reset' ? 'Send reset link' : registering ? 'Create account' : 'Sign in'} busy={busy}
        disabled={configBlocked || (mode === 'reset' && !email.trim())} onPress={submit} />

      {mode === 'reset' ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => switchMode('sign-in')} style={styles.backLink}>
        <Icon name="arrow-back" size={15} color={colors.primary} /><Text style={[type.label, { color: colors.primary }]}>Back to sign in</Text>
      </Pressable> : <>
        <View style={styles.divider}><View style={[styles.rule, { backgroundColor: colors.border }]} /><Text style={[type.caption, { color: colors.textSubtle }]}>or</Text><View style={[styles.rule, { backgroundColor: colors.border }]} /></View>
        <Button fullWidth variant="secondary" icon="logo-google" label="Continue with Google" disabled={busy || configBlocked} onPress={() => void perform(signInWithGoogle)} />
      </>}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', padding: 4, borderRadius: radius.md, marginBottom: space.xs },
  segmentItem: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  forgot: { alignSelf: 'flex-end', minHeight: 36, justifyContent: 'center' },
  notice: { marginTop: space.sm },
  primary: { marginTop: space.md },
  backLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: 44, marginTop: space.sm },
  divider: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.md },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
