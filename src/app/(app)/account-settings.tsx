import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { InfoRow, SettingsButton, SettingsField, SettingsSection, StatusText, useScreenColors } from '@/src/components/settings-ui';
import { signOut } from '@/lib/supabase/auth';
import { BackButton, Card, PageHeader, ScrollScreen, StateView, useConfirm } from '@/src/components/ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { MIN_PASSWORD_LENGTH } from '@/lib/settings/model';
import { useRegionalSettings } from '@/lib/settings/regional';
import { changePassword, getAccountProfile, requestEmailChange, signOutOtherSessions, type AccountProfile } from '@/lib/supabase/services/profile';

type Message = { text: string; tone: 'error' | 'success' | 'info' } | null;

export default function AccountSettingsScreen() {
  const router = useRouter();
  const colors = useScreenColors();
  const confirm = useConfirm();
  const { formatDate } = useRegionalSettings();
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState<Message>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<Message>(null);

  const [sessionBusy, setSessionBusy] = useState(false);
  const [sessionMessage, setSessionMessage] = useState<Message>(null);
  const [signingOut, setSigningOut] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    const result = await getAccountProfile();
    if (result.error) setLoadError(result.error); else setAccount(result.data);
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function submitEmail() {
    setEmailBusy(true); setEmailMessage(null);
    const result = await requestEmailChange(newEmail, account?.email ?? null);
    setEmailBusy(false);
    if (result.error || !result.data) { setEmailMessage({ text: result.error ?? 'The email change could not be requested.', tone: 'error' }); return; }
    setNewEmail('');
    setAccount((current) => current ? { ...current, pendingEmail: result.data } : current);
    setEmailMessage({ text: `Check ${result.data} (and possibly your current inbox) for a confirmation link. Your email changes only after confirmation.`, tone: 'success' });
  }

  async function submitPassword() {
    setPasswordBusy(true); setPasswordMessage(null);
    const result = await changePassword(currentPassword, nextPassword, confirmPassword);
    setPasswordBusy(false);
    if (result.error) { setPasswordMessage({ text: result.error, tone: 'error' }); return; }
    setCurrentPassword(''); setNextPassword(''); setConfirmPassword('');
    setPasswordMessage({ text: 'Password changed.', tone: 'success' });
  }

  async function signOutOthers() {
    if (!(await confirm({ title: 'Sign out other devices?', message: 'Other devices will not be able to refresh their session. They stay signed in until their current session token expires (usually within an hour).', confirmLabel: 'Sign out others', destructive: false }))) return;
    setSessionBusy(true); setSessionMessage(null);
    const result = await signOutOtherSessions();
    setSessionBusy(false);
    setSessionMessage(result.error ? { text: result.error, tone: 'error' } : { text: 'Other sessions were revoked. They end when their current token expires.', tone: 'success' });
  }

  async function signOutHere() {
    setSigningOut(true);
    const { error } = await signOut();
    if (error) { setSigningOut(false); setSessionMessage({ text: error, tone: 'error' }); }
  }

  return <ScrollScreen maxWidth={720} keyboard>
      <BackButton label="Settings" onPress={() => router.push('/(app)/settings')} />
      <PageHeader eyebrow="Account" title="Account & security" subtitle="Email, password and signed-in sessions." />
      {loading && !account ? <StateView kind="loading" message="Loading your account…" />
        : loadError && !account ? <Card><StateView kind="error" title="Account unavailable" message={loadError} actionLabel="Try again" onAction={() => void load()} /></Card>
          : <>
            <SettingsSection icon="person-outline" title="Account">
              <InfoRow label="Email" value={account?.email ?? 'Not set'} />
              {account?.pendingEmail ? <InfoRow label="Pending email" value={`${account.pendingEmail} (awaiting confirmation)`} /> : null}
              <InfoRow label="Created" value={formatDate(account?.createdAt)} />
              <InfoRow label="Password sign-in" value={account?.hasPassword ? 'Enabled' : 'Not used by this account'} />
            </SettingsSection>

            <SettingsSection icon="mail-outline" title="Change email" description="Supabase sends a confirmation link. Your sign-in email changes only after the link is confirmed.">
              <SettingsField label="New email" value={newEmail} onChangeText={setNewEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" autoCorrect={false} maxLength={254} onSubmitEditing={() => void submitEmail()} />
              <View style={styles.actions}><SettingsButton label="Send confirmation" tone="primary" onPress={() => void submitEmail()} busy={emailBusy} disabled={!newEmail.trim()} /></View>
              <StatusText message={emailMessage?.text ?? null} tone={emailMessage?.tone ?? 'info'} />
            </SettingsSection>

            <SettingsSection icon="key-outline" title="Change password" description={account?.hasPassword ? `Use at least ${MIN_PASSWORD_LENGTH} characters. You will stay signed in on this device.` : undefined}>
              {account?.hasPassword ? <>
                <SettingsField label="Current password" value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" maxLength={72} />
                <SettingsField label="New password" value={nextPassword} onChangeText={setNextPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" maxLength={72} />
                <SettingsField label="Confirm new password" value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" maxLength={72} onSubmitEditing={() => void submitPassword()} />
                <View style={styles.actions}><SettingsButton label="Change password" tone="primary" onPress={() => void submitPassword()} busy={passwordBusy} disabled={!currentPassword || !nextPassword || !confirmPassword} /></View>
                <StatusText message={passwordMessage?.text ?? null} tone={passwordMessage?.tone ?? 'info'} />
              </> : <Text style={{ color: colors.textMuted, lineHeight: 20 }}>This account signs in without a password (for example a magic link or another provider). Use “Forgot password” on the sign-in screen if you want to add one.</Text>}
            </SettingsSection>

            <SettingsSection icon="phone-portrait-outline" title="Sessions" description="Signing out other devices revokes their refresh tokens. They are not cut off instantly: each stays signed in until its current access token expires.">
              <View style={styles.actions}>
                <SettingsButton label="Sign out other devices" onPress={() => void signOutOthers()} busy={sessionBusy} />
                <SettingsButton label="Sign out" tone="danger" onPress={() => void signOutHere()} busy={signingOut} />
              </View>
              <StatusText message={sessionMessage?.text ?? null} tone={sessionMessage?.tone ?? 'info'} />
            </SettingsSection>
          </>}
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
