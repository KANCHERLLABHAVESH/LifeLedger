import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { InfoRow, ProfileAvatar, SettingsButton, SettingsField, SettingsSection, StatusText } from '@/src/components/settings-ui';
import { BackButton, Card, PageHeader, ScrollScreen, StateView, useConfirm } from '@/src/components/ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { validateFullName } from '@/lib/settings/model';
import { useRegionalSettings } from '@/lib/settings/regional';
import { getAccountProfile, removeAvatar, updateProfile, uploadAvatar, type AccountProfile } from '@/lib/supabase/services/profile';

type Message = { text: string; tone: 'error' | 'success' } | null;

export default function ProfileScreen() {
  const router = useRouter();
  const confirm = useConfirm();
  const { formatDate } = useRegionalSettings();
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarVersion, setAvatarVersion] = useState(0);
  const [message, setMessage] = useState<Message>(null);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    const result = await getAccountProfile();
    if (result.error) setLoadError(result.error);
    else if (result.data) { setAccount(result.data); setName(result.data.profile.full_name ?? ''); }
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function startEditing() { setName(account?.profile.full_name ?? ''); setMessage(null); setEditing(true); }
  function cancelEditing() { setName(account?.profile.full_name ?? ''); setMessage(null); setEditing(false); }

  async function save() {
    const checked = validateFullName(name);
    if (checked.error) { setMessage({ text: checked.error, tone: 'error' }); return; }
    setSaving(true); setMessage(null);
    const result = await updateProfile({ full_name: checked.value });
    setSaving(false);
    if (result.error || !result.data) { setMessage({ text: result.error ?? 'Your profile could not be saved.', tone: 'error' }); return; }
    setAccount((current) => current ? { ...current, profile: result.data! } : current);
    setEditing(false);
    setMessage({ text: 'Profile saved.', tone: 'success' });
  }

  async function changePhoto() {
    setMessage(null);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const mimeType = asset.mimeType ?? asset.file?.type ?? 'image/jpeg';
      setAvatarBusy(true);
      const content = Platform.OS === 'web' && asset.file ? await asset.file.arrayBuffer() : await new File(asset.uri).arrayBuffer();
      const result = await uploadAvatar(content, mimeType);
      if (result.error || !result.data) setMessage({ text: result.error ?? 'Your photo could not be uploaded.', tone: 'error' });
      else { setAccount((current) => current ? { ...current, profile: result.data! } : current); setAvatarVersion((value) => value + 1); setMessage({ text: 'Profile photo updated.', tone: 'success' }); }
    } catch (cause) {
      setMessage({ text: cause instanceof Error ? cause.message : 'The photo picker could not be opened.', tone: 'error' });
    } finally { setAvatarBusy(false); }
  }

  async function deletePhoto() {
    if (!(await confirm({ title: 'Remove profile photo?', message: 'Your initials will be shown instead.', confirmLabel: 'Remove' }))) return;
    setAvatarBusy(true); setMessage(null);
    const result = await removeAvatar();
    setAvatarBusy(false);
    if (result.error || !result.data) setMessage({ text: result.error ?? 'The photo could not be removed.', tone: 'error' });
    else { setAccount((current) => current ? { ...current, profile: result.data! } : current); setMessage({ text: 'Profile photo removed.', tone: 'success' }); }
  }

  const profile = account?.profile;
  return <ScrollScreen maxWidth={720} keyboard>
      <BackButton label="Settings" onPress={() => router.push('/(app)/settings')} />
      <PageHeader eyebrow="Account" title="Profile" subtitle="Your name and photo, shown across LifeLedger." />
      {loading && !account ? <StateView kind="loading" message="Loading your profile…" />
        : loadError && !account ? <Card><StateView kind="error" title="Profile unavailable" message={loadError} actionLabel="Try again" onAction={() => void load()} /></Card>
          : <>
            <SettingsSection icon="camera-outline" title="Profile photo" description="JPEG, PNG or WebP up to 5 MB. Stored privately in your account.">
              <View style={styles.avatarRow}>
                <ProfileAvatar avatarUrl={profile?.avatar_url ?? null} name={profile?.full_name ?? null} email={account?.email ?? null} size={88} version={avatarVersion} />
                <View style={styles.avatarActions}>
                  <SettingsButton label={profile?.avatar_url ? 'Change photo' : 'Add photo'} onPress={() => void changePhoto()} busy={avatarBusy} />
                  {profile?.avatar_url ? <SettingsButton label="Remove photo" tone="danger" onPress={() => void deletePhoto()} disabled={avatarBusy} /> : null}
                </View>
              </View>
            </SettingsSection>

            <SettingsSection icon="person-outline" title="Details">
              {editing ? <>
                <SettingsField label="Full name" value={name} onChangeText={setName} maxLength={100} autoComplete="name" placeholder="Your name" onSubmitEditing={() => void save()} />
                <View style={styles.actions}>
                  <SettingsButton label="Save" tone="primary" onPress={() => void save()} busy={saving} />
                  <SettingsButton label="Cancel" onPress={cancelEditing} disabled={saving} />
                </View>
              </> : <>
                <InfoRow label="Full name" value={profile?.full_name || 'Not set'} />
                <InfoRow label="Email" value={account?.email ?? 'Not set'} />
                {account?.pendingEmail ? <InfoRow label="Pending email" value={`${account.pendingEmail} (awaiting confirmation)`} /> : null}
                <InfoRow label="Member since" value={formatDate(account?.createdAt)} />
                <View style={styles.actions}>
                  <SettingsButton label="Edit profile" tone="primary" onPress={startEditing} />
                  <SettingsButton label="Change email or password" onPress={() => router.push('/(app)/account-settings')} />
                </View>
              </>}
              <StatusText message={message?.text ?? null} tone={message?.tone ?? 'info'} />
            </SettingsSection>
          </>}
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
  avatarActions: { gap: 8, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
