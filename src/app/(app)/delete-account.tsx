import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BackButton, Icon, Notice, PageHeader, ScrollScreen, useConfirm } from '@/src/components/ui';
import { radius, space, type } from '@/lib/ui/tokens';

import { SettingsButton, SettingsField, SettingsSection, StatusText, useScreenColors } from '@/src/components/settings-ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { DELETE_CONFIRMATION_PHRASE, isDeletionConfirmed } from '@/lib/settings/model';
import { requestAccountDeletion } from '@/lib/supabase/services/profile';

const CONSEQUENCES = [
  'Your profile, documents, products, warranties, receipts and notification settings are permanently deleted.',
  'Every file you uploaded (documents, receipts and your profile photo) is removed from storage.',
  'All devices are signed out and push notifications stop.',
  'This cannot be undone. Export or download anything you want to keep first.',
];

export default function DeleteAccountScreen() {
  const router = useRouter();
  const colors = useScreenColors();
  const confirm = useConfirm();
  const [acknowledged, setAcknowledged] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = isDeletionConfirmed(typed, acknowledged);

  async function submit() {
    if (!ready) return;
    if (!(await confirm({ title: 'Permanently delete your account?', message: 'All of your LifeLedger data and files will be erased. This cannot be undone.', confirmLabel: 'Delete account' }))) return;
    setBusy(true); setError(null);
    const result = await requestAccountDeletion(typed);
    setBusy(false);
    // On success the session is cleared, and the protected router returns to sign-in.
    if (result.error) setError(result.error);
  }

  return <ScrollScreen maxWidth={720} keyboard>
    <BackButton label="Settings" onPress={() => router.push('/(app)/settings')} />
    <PageHeader eyebrow="Privacy" title="Delete account" subtitle="Permanently erase your LifeLedger account, records and stored files." />
    <Notice tone="danger" message="This is permanent. Deleted data and files cannot be recovered." />

    <SettingsSection icon="alert-circle-outline" title="What will happen">
      {CONSEQUENCES.map((item) => <View key={item} style={styles.bullet}><Icon name="close-circle" size={16} color={colors.danger} /><Text style={[type.body, styles.bulletText, { color: colors.text }]}>{item}</Text></View>)}
    </SettingsSection>

    <SettingsSection icon="trash-outline" title="Confirm">
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledged }} onPress={() => setAcknowledged((value) => !value)} style={styles.checkRow}>
        <View style={[styles.checkbox, { borderColor: colors.danger, backgroundColor: acknowledged ? colors.danger : colors.surface }]}>{acknowledged ? <Icon name="checkmark" size={16} color={colors.dangerText} /> : null}</View>
        <Text style={[type.body, styles.bulletText, { color: colors.text }]}>I understand that my account and all of its data will be permanently deleted.</Text>
      </Pressable>
      <SettingsField label={`Type ${DELETE_CONFIRMATION_PHRASE} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
      <View style={styles.actions}>
        <SettingsButton label="Cancel" onPress={() => router.push('/(app)/settings')} disabled={busy} />
        <SettingsButton label="Delete my account" tone="danger" icon="trash-outline" onPress={() => void submit()} busy={busy} disabled={!ready} accessibilityHint="Permanently deletes your account after one more confirmation" />
      </View>
      <StatusText message={error} tone="error" />
    </SettingsSection>
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  bullet: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, marginBottom: space.sm },
  bulletText: { flex: 1 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, marginBottom: space.xs },
  checkbox: { width: 24, height: 24, borderRadius: radius.sm - 2, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm, marginTop: space.sm },
});
