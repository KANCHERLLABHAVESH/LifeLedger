import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, Notice, PageHeader, ScrollScreen, SkeletonList, ToggleRow } from '@/src/components/ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { space, type } from '@/lib/ui/tokens';
import { registerForNotifications, unregisterCurrentDevice } from '@/lib/notifications/registration';
import { showMessage } from '@/lib/platform/feedback';
import { REMINDER_LOCAL_HOUR } from '@/lib/notifications/scheduler';
import { currentDeviceTimeZone, getNotificationPreferences, updateNotificationPreferences, type NotificationChannel, type NotificationPreference } from '@/lib/supabase/services/notifications';
import { useAppTheme } from '@/lib/settings/theme';

const REMINDERS = [30, 15, 7, 1, 0];
type EditablePreferences = Pick<NotificationPreference, 'enabled' | 'warranty_reminders_enabled' | 'reminder_days' | 'expired_follow_up_days' | 'notification_channels'>;
const DEFAULTS: EditablePreferences = { enabled: true, warranty_reminders_enabled: true, reminder_days: REMINDERS, expired_follow_up_days: null, notification_channels: ['in_app'] };

export default function NotificationPreferencesScreen() {
  const { colors } = useAppTheme();
  const router = useRouter();
  const [preferences, setPreferences] = useState<EditablePreferences>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  // Reminders follow the time zone saved on the server (editable in Settings), not this device's zone.
  // The device zone is only shown until the saved value has loaded.
  const [savedTimeZone, setSavedTimeZone] = useState<string | null>(null);
  const timeZone = savedTimeZone ?? currentDeviceTimeZone() ?? 'UTC';
  const load = useCallback(async () => {
    setLoading(true);
    const result = await getNotificationPreferences();
    if (result.error) showMessage('Preferences unavailable', result.error);
    else if (result.data) setSavedTimeZone(result.data.timezone ?? 'UTC');
    if (!result.error && result.data) setPreferences({ enabled: result.data.enabled, warranty_reminders_enabled: result.data.warranty_reminders_enabled, reminder_days: result.data.reminder_days, expired_follow_up_days: result.data.expired_follow_up_days, notification_channels: result.data.notification_channels });
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function toggleDay(day: number) {
    setPreferences((current) => ({ ...current, reminder_days: current.reminder_days.includes(day) ? current.reminder_days.filter((value) => value !== day) : [...current.reminder_days, day].sort((a, b) => b - a) }));
  }
  function toggleChannel(channel: NotificationChannel) {
    setPreferences((current) => {
      const selected = current.notification_channels.includes(channel) ? current.notification_channels.filter((value) => value !== channel) : [...current.notification_channels, channel];
      return { ...current, notification_channels: selected.length ? selected : ['in_app'] };
    });
  }
  async function enableThisDevice() {
    const result = await registerForNotifications();
    setPermissionMessage(result.message);
    if (result.ok && result.platform) {
      const channel: NotificationChannel = result.platform === 'web' ? 'web_push' : 'native_push';
      const channels = [...new Set<NotificationChannel>([...preferences.notification_channels, channel])];
      // Save the channel now: a registered device that is not in the saved channels would never receive push.
      const saved = await updateNotificationPreferences({ notification_channels: channels });
      if (saved.error) setPermissionMessage(`${result.message} The push channel could not be saved: ${saved.error}`);
      else setPreferences((current) => ({ ...current, notification_channels: saved.data?.notification_channels ?? channels }));
    }
  }
  async function removeThisDevice() {
    const result = await unregisterCurrentDevice();
    setPermissionMessage(result.error ?? 'This device/browser was unregistered.');
  }
  async function save() {
    if (!preferences.reminder_days.length) { showMessage('Choose a reminder', 'Select at least one reminder date.'); return; }
    setSaving(true);
    const result = await updateNotificationPreferences(preferences);
    setSaving(false);
    if (result.error) showMessage('Could not save preferences', result.error); else showMessage('Preferences saved', 'Your reminder settings have been updated.');
  }

  return <ScrollScreen maxWidth={780}>
    <PageHeader eyebrow="Account" title="Notification preferences" subtitle="Choose when LifeLedger reminds you. Reminders are processed securely in the background."
      actions={<Button variant="secondary" icon="notifications-outline" label="History" onPress={() => router.push('/(app)/notifications')} />} />
    {loading ? <SkeletonList rows={3} label="Loading preferences" /> : <>
      <Card style={styles.panel}>
        <ToggleRow first label="Notifications enabled" detail="Master switch for in-app and push notifications." value={preferences.enabled} onPress={() => setPreferences((current) => ({ ...current, enabled: !current.enabled }))} />
        <ToggleRow label="Warranty reminders" detail="Receive reminders about upcoming and expired warranties." value={preferences.warranty_reminders_enabled} onPress={() => setPreferences((current) => ({ ...current, warranty_reminders_enabled: !current.warranty_reminders_enabled }))} />
      </Card>
      <Card style={styles.panel}>
        <Text style={[type.heading, { color: colors.text }]}>Reminder schedule</Text>
        <Text style={[type.caption, styles.help, { color: colors.textMuted }]}>Choose one or more dates before expiry. Reminders are sent from about {REMINDER_LOCAL_HOUR}:00 in your time zone ({timeZone}).</Text>
        <View style={styles.chips}>{REMINDERS.map((day) => <Chip key={day} icon={preferences.reminder_days.includes(day) ? 'checkmark' : undefined} label={day === 0 ? 'Expiry day' : `${day} days before`} selected={preferences.reminder_days.includes(day)} onPress={() => toggleDay(day)} />)}</View>
        <ToggleRow label="Expired warranty follow-up" detail="One follow-up after a warranty expires." value={preferences.expired_follow_up_days !== null} onPress={() => setPreferences((current) => ({ ...current, expired_follow_up_days: current.expired_follow_up_days === null ? 30 : null }))} />
      </Card>
      <Card style={styles.panel}>
        <Text style={[type.heading, { color: colors.text }]}>Delivery channels</Text>
        <Text style={[type.caption, styles.help, { color: colors.textMuted }]}>In-app history is always available. Push requires permission on each device or browser.</Text>
        <View style={styles.chips}>
          <Chip icon="albums-outline" label="In-app history · always on" selected onPress={() => undefined} />
          <Chip icon="phone-portrait-outline" label="Android and iOS push" selected={preferences.notification_channels.includes('native_push')} onPress={() => toggleChannel('native_push')} />
          <Chip icon="globe-outline" label="Web browser push" selected={preferences.notification_channels.includes('web_push')} onPress={() => toggleChannel('web_push')} />
        </View>
        <View style={styles.deviceActions}>
          <Button variant="ghost" icon="notifications-circle-outline" label={`Enable on this ${Platform.OS === 'web' ? 'browser' : 'device'}`} onPress={() => void enableThisDevice()} />
          <Button variant="dangerGhost" icon="close-circle-outline" label="Unregister this device" onPress={() => void removeThisDevice()} />
        </View>
        {permissionMessage ? <View accessibilityLiveRegion="polite" style={styles.message}><Notice tone="info" message={permissionMessage} /></View> : null}
      </Card>
      <View style={styles.actions}><Button icon="checkmark" label={saving ? 'Saving…' : 'Save preferences'} busy={saving} onPress={() => void save()} /></View>
    </>}
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  panel: { marginBottom: space.lg },
  help: { marginTop: space.xxs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md, marginBottom: space.sm },
  deviceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  message: { marginTop: space.md },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
