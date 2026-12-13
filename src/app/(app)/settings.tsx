import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { ChoiceChip, InfoRow, ProfileAvatar, SettingsButton, SettingsField, SettingsSection, StatusText, useScreenColors } from '@/src/components/settings-ui';
import { AdminConsoleEntry } from '@/src/components/admin/admin-entry';
import { Card, PageHeader, ScrollScreen, StateView } from '@/src/components/ui';
import { space, type } from '@/lib/ui/tokens';
import { PERMISSION_LABELS, getDeviceNotificationPermission } from '@/lib/notifications/permission-status';
import type { PermissionState } from '@/lib/notifications/permission';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { showMessage } from '@/lib/platform/feedback';
import { COMMON_TIME_ZONES, CURRENCY_OPTIONS, DATE_FORMAT_OPTIONS, THEME_OPTIONS, formatBytes, isIanaZone } from '@/lib/settings/model';
import { useRegionalSettings } from '@/lib/settings/regional';
import { useAppTheme } from '@/lib/settings/theme';
import { signOut } from '@/lib/supabase/auth';
import type { DateFormatPreference } from '@/lib/supabase/database.types';
import { currentDeviceTimeZone, getNotificationPreferences, updateNotificationPreferences, type NotificationPreference } from '@/lib/supabase/services/notifications';
import { getAccountProfile, getAccountStats, updateProfile, type AccountProfile, type AccountStats } from '@/lib/supabase/services/profile';

export default function SettingsScreen() {
  const router = useRouter();
  const colors = useScreenColors();
  const { preference: theme, setPreference: setTheme } = useAppTheme();
  const regional = useRegionalSettings();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [account, setAccount] = useState<AccountProfile | null>(null);
  const [stats, setStats] = useState<AccountStats | null>(null);
  const [notifications, setNotifications] = useState<NotificationPreference | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [regionalMessage, setRegionalMessage] = useState<{ text: string; tone: 'error' | 'success' } | null>(null);
  const [zoneInput, setZoneInput] = useState('');
  const [savingRegional, setSavingRegional] = useState(false);
  const deviceZone = currentDeviceTimeZone();

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    const [profile, accountStats, preferences, permissionState] = await Promise.all([getAccountProfile(), getAccountStats(), getNotificationPreferences(), getDeviceNotificationPermission()]);
    if (profile.error) setLoadError(profile.error); else setAccount(profile.data);
    setStats(accountStats.data ?? null);
    setNotifications(preferences.data ?? null);
    setPermission(permissionState);
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function saveRegional(change: { currency?: string | null; dateFormat?: DateFormatPreference; timeZone?: string }) {
    setSavingRegional(true); setRegionalMessage(null);
    const results = await Promise.all([
      change.currency !== undefined || change.dateFormat !== undefined
        ? updateProfile({ ...(change.currency !== undefined ? { preferred_currency: change.currency } : {}), ...(change.dateFormat !== undefined ? { date_format: change.dateFormat } : {}) })
        : Promise.resolve({ data: null, error: null }),
      change.timeZone !== undefined ? updateNotificationPreferences({ timezone: change.timeZone }) : Promise.resolve({ data: null, error: null }),
    ]);
    const error = results[0].error ?? results[1].error;
    setSavingRegional(false);
    if (error) { setRegionalMessage({ text: error, tone: 'error' }); return; }
    await regional.refresh();
    if (results[0].data && account) setAccount({ ...account, profile: results[0].data });
    if (results[1].data) setNotifications(results[1].data as NotificationPreference);
    setRegionalMessage({ text: 'Saved. Existing amounts and dates are unchanged; only how they are shown changes.', tone: 'success' });
  }

  function saveTypedZone() {
    const zone = zoneInput.trim();
    if (!isIanaZone(zone)) { setRegionalMessage({ text: 'Enter a time zone such as Asia/Kolkata or Europe/London.', tone: 'error' }); return; }
    setZoneInput('');
    void saveRegional({ timeZone: zone });
  }

  async function handleSignOut() {
    const result = await signOut();
    if (result.error) showMessage('Could not sign out', result.error);
    else if (result.warning) showMessage('Signed out', result.warning);
  }

  const profile = account?.profile;
  const savedZone = notifications?.timezone ?? null;
  const reminderDays = notifications?.reminder_days ?? [];
  const reminderSummary = notifications
    ? !notifications.enabled ? 'All notifications are off.'
      : !notifications.warranty_reminders_enabled ? 'Warranty reminders are off.'
        : `Reminders: ${[...reminderDays].sort((a, b) => b - a).map((day) => day === 0 ? 'expiry day' : `${day}d`).join(', ')}${notifications.expired_follow_up_days ? ` · follow-up ${notifications.expired_follow_up_days}d after expiry` : ''}`
    : 'Notification preferences are unavailable.';

  return <ScrollScreen maxWidth={1100} keyboard>
      <PageHeader eyebrow="Account" title="Settings" subtitle="Profile, security, notifications, appearance and regional preferences." />
      <AdminConsoleEntry />
      {loading && !account ? <StateView kind="loading" message="Loading your settings…" />
        : loadError && !account ? <Card><StateView kind="error" title="Settings unavailable" message={loadError} actionLabel="Try again" onAction={() => void load()} /></Card>
          : <View style={[styles.grid, wide && styles.gridWide]}>
            <View style={[styles.column, wide && styles.columnWide]}>
              <SettingsSection icon="person-circle-outline" title="Profile">
                <View style={styles.profileRow}>
                  <ProfileAvatar avatarUrl={profile?.avatar_url ?? null} name={profile?.full_name ?? null} email={account?.email ?? null} size={60} />
                  <View style={styles.profileCopy}>
                    <Text style={[type.heading, { color: colors.text }]}>{profile?.full_name || 'Add your name'}</Text>
                    <Text style={[type.caption, { color: colors.textMuted }]}>{account?.email ?? 'No email'}</Text>
                  </View>
                </View>
                <SettingsButton label="Edit profile" onPress={() => router.push('/(app)/profile')} />
              </SettingsSection>

              <SettingsSection icon="lock-closed-outline" title="Account and security" description="Email, password, sessions and sign out.">
                <SettingsButton label="Manage account" onPress={() => router.push('/(app)/account-settings')} />
                <SettingsButton label="Sign out" onPress={() => void handleSignOut()} />
              </SettingsSection>

              <SettingsSection icon="notifications-outline" title="Notifications" description={reminderSummary}>
                <InfoRow label="This device" value={permission ? PERMISSION_LABELS[permission] : 'Checking…'} />
                <InfoRow label="Reminder time zone" value={savedZone ?? 'Not set (UTC until saved)'} />
                <SettingsButton label="Manage notifications" onPress={() => router.push('/(app)/notification-preferences')} />
              </SettingsSection>

              <SettingsSection icon="color-palette-outline" title="Appearance" description="Saved on this device.">
                <View accessibilityRole="radiogroup" style={styles.chips}>{THEME_OPTIONS.map((option) => <ChoiceChip key={option.value} label={option.label} selected={theme === option.value} onPress={() => void setTheme(option.value)} />)}</View>
              </SettingsSection>
            </View>

            <View style={[styles.column, wide && styles.columnWide]}>
              <SettingsSection icon="globe-outline" title="Regional" description="Changes how amounts and dates are shown. Saved amounts are never converted.">
                <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Currency for amounts without a recorded currency</Text>
                <View accessibilityRole="radiogroup" style={styles.chips}>
                  <ChoiceChip label="Not set" selected={!profile?.preferred_currency} onPress={() => void saveRegional({ currency: null })} />
                  {CURRENCY_OPTIONS.map((code) => <ChoiceChip key={code} label={code} selected={profile?.preferred_currency === code} onPress={() => void saveRegional({ currency: code })} />)}
                </View>
                <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Date format</Text>
                <View accessibilityRole="radiogroup" style={styles.chips}>{DATE_FORMAT_OPTIONS.map((option) => <ChoiceChip key={option.value} label={option.label} selected={(profile?.date_format ?? 'system') === option.value} onPress={() => void saveRegional({ dateFormat: option.value })} />)}</View>
                <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Time zone (used for reminders and timestamps) · current: {savedZone ?? 'not set'}</Text>
                <View accessibilityRole="radiogroup" style={styles.chips}>
                  {deviceZone && isIanaZone(deviceZone) ? <ChoiceChip label={`This device (${deviceZone})`} selected={savedZone === deviceZone} onPress={() => void saveRegional({ timeZone: deviceZone })} /> : null}
                  {COMMON_TIME_ZONES.filter((zone) => zone !== deviceZone).map((zone) => <ChoiceChip key={zone} label={zone} selected={savedZone === zone} onPress={() => void saveRegional({ timeZone: zone })} />)}
                </View>
                <View style={styles.zoneRow}>
                  <View style={styles.zoneInput}><SettingsField label="Other time zone" value={zoneInput} onChangeText={setZoneInput} placeholder="e.g. Europe/Paris" autoCapitalize="none" autoCorrect={false} onSubmitEditing={saveTypedZone} /></View>
                  <SettingsButton label="Use" onPress={saveTypedZone} disabled={!zoneInput.trim()} />
                </View>
                <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Preview: {regional.formatDate(new Date().toISOString())} · {regional.formatAmount(1234.5, null).text}</Text>
                {savingRegional ? <ActivityIndicator color={colors.primary} /> : null}
                <StatusText message={regionalMessage?.text ?? null} tone={regionalMessage?.tone ?? 'info'} />
              </SettingsSection>

              <SettingsSection icon="server-outline" title="Storage and records" description="Counts come from your own records only.">
                <InfoRow label="Documents" value={stats ? String(stats.documents) : '—'} />
                <InfoRow label="Products" value={stats ? String(stats.products) : '—'} />
                <InfoRow label="Warranties" value={stats ? String(stats.warranties) : '—'} />
                <InfoRow label="Files stored" value={stats?.storage ? `${formatBytes(stats.storage.totalBytes)} in ${stats.storage.objectCount} ${stats.storage.objectCount === 1 ? 'file' : 'files'}` : 'Unavailable'} />
                <StatusText message={stats?.storageUnavailableReason ?? null} tone="info" />
              </SettingsSection>

              <SettingsSection icon="shield-outline" title="Privacy" description="Permanently delete your account, records and stored files.">
                <SettingsButton label="Delete account…" tone="danger" onPress={() => router.push('/(app)/delete-account')} />
              </SettingsSection>
            </View>
          </View>}
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  grid: { gap: 0 }, gridWide: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-start' },
  column: { width: '100%' }, columnWide: { flex: 1, width: undefined },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  profileCopy: { flex: 1, minWidth: 0, gap: 3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  label: { fontWeight: '600', marginTop: space.sm },
  zoneRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  zoneInput: { flex: 1 },
});
