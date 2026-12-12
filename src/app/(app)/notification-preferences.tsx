import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { registerForNotifications, unregisterCurrentDevice } from '@/lib/notifications/registration';
import { showMessage } from '@/lib/platform/feedback';
import { getNotificationPreferences, updateNotificationPreferences, type NotificationChannel, type NotificationPreference } from '@/lib/supabase/services/notifications';

const REMINDERS = [30, 15, 7, 1, 0];
type EditablePreferences = Pick<NotificationPreference, 'enabled' | 'warranty_reminders_enabled' | 'reminder_days' | 'expired_follow_up_days' | 'notification_channels'>;
const DEFAULTS: EditablePreferences = { enabled: true, warranty_reminders_enabled: true, reminder_days: REMINDERS, expired_follow_up_days: null, notification_channels: ['in_app'] };

export default function NotificationPreferencesScreen() {
  const [preferences, setPreferences] = useState<EditablePreferences>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    const result = await getNotificationPreferences();
    if (result.error) showMessage('Preferences unavailable', result.error);
    else if (result.data) setPreferences({ enabled: result.data.enabled, warranty_reminders_enabled: result.data.warranty_reminders_enabled, reminder_days: result.data.reminder_days, expired_follow_up_days: result.data.expired_follow_up_days, notification_channels: result.data.notification_channels });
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
      setPreferences((current) => ({ ...current, notification_channels: [...new Set<NotificationChannel>([...current.notification_channels, channel])] }));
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

  return <SafeAreaView edges={['top']} style={styles.screen}><ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>PERSONALIZE UPDATES</Text><Text style={styles.title}>Notification preferences</Text><Text style={styles.subtitle}>Choose when LifeLedger reminds you. Reminders are processed securely in the background.</Text>
    {loading ? <View style={styles.state}><ActivityIndicator color="#176b5b" /></View> : <>
      <View style={styles.panel}><Toggle label="Notifications enabled" detail="Master switch for in-app and push notifications." value={preferences.enabled} onPress={() => setPreferences((current) => ({ ...current, enabled: !current.enabled }))} /><Toggle label="Warranty reminders" detail="Receive reminders about upcoming and expired warranties." value={preferences.warranty_reminders_enabled} onPress={() => setPreferences((current) => ({ ...current, warranty_reminders_enabled: !current.warranty_reminders_enabled }))} /></View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Reminder schedule</Text><Text style={styles.help}>Choose one or more dates before expiry.</Text><View style={styles.chips}>{REMINDERS.map((day) => <Choice key={day} label={day === 0 ? 'Expiry day' : `${day} days before`} selected={preferences.reminder_days.includes(day)} onPress={() => toggleDay(day)} />)}</View><Toggle label="Expired warranty follow-up" detail="One follow-up after a warranty expires." value={preferences.expired_follow_up_days !== null} onPress={() => setPreferences((current) => ({ ...current, expired_follow_up_days: current.expired_follow_up_days === null ? 30 : null }))} /></View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Delivery channels</Text><Text style={styles.help}>In-app history is always available. Push requires permission on each device or browser.</Text><Text style={styles.label}>In-app history · always on</Text><View style={styles.chips}><Choice label="Android and iOS push" selected={preferences.notification_channels.includes('native_push')} onPress={() => toggleChannel('native_push')} /><Choice label="Web browser push" selected={preferences.notification_channels.includes('web_push')} onPress={() => toggleChannel('web_push')} /></View>
        <View style={styles.deviceActions}><Pressable accessibilityRole="button" onPress={() => void enableThisDevice()} style={styles.secondaryButton}><Text style={styles.secondaryText}>Enable on this {Platform.OS === 'web' ? 'browser' : 'device'}</Text></Pressable><Pressable accessibilityRole="button" onPress={() => void removeThisDevice()} style={styles.removeButton}><Text style={styles.removeText}>Unregister this device</Text></Pressable></View>{permissionMessage ? <Text accessibilityLiveRegion="polite" style={styles.help}>{permissionMessage}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()} style={[styles.saveButton, saving && styles.disabled]}><Text style={styles.saveText}>{saving ? 'Saving…' : 'Save preferences'}</Text></Pressable>
    </>}
  </ScrollView></SafeAreaView>;
}

function Toggle({ label, detail, value, onPress }: { label: string; detail: string; value: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: value }} onPress={onPress} style={styles.toggle}><View style={styles.toggleCopy}><Text style={styles.label}>{label}</Text><Text style={styles.help}>{detail}</Text></View><View style={[styles.switch, value && styles.switchOn]}><View style={[styles.knob, value && styles.knobOn]} /></View></Pressable>;
}
function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={onPress} style={[styles.choice, selected && styles.choiceOn]}><Text style={[styles.choiceText, selected && styles.choiceTextOn]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { width: '100%', maxWidth: 780, alignSelf: 'center', paddingHorizontal: 20, paddingVertical: 24, paddingBottom: 42 }, eyebrow: { color: '#688177', fontSize: 10, fontWeight: '800', letterSpacing: 1.6 }, title: { color: '#20332a', fontSize: 27, fontWeight: '700', marginTop: 6 }, subtitle: { color: '#748179', fontSize: 12, lineHeight: 18, marginTop: 7, marginBottom: 14 }, panel: { backgroundColor: '#fff', borderRadius: 16, padding: 17, borderWidth: 1, borderColor: '#e8ede9', marginTop: 11 }, panelTitle: { color: '#33463b', fontSize: 14, fontWeight: '700' }, help: { color: '#819087', fontSize: 10, lineHeight: 15, marginTop: 4 }, toggle: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 15, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f0f3f0' }, toggleCopy: { flex: 1 }, label: { color: '#35483d', fontSize: 12, fontWeight: '700' }, switch: { width: 42, height: 24, borderRadius: 14, backgroundColor: '#dfe6e1', padding: 3, justifyContent: 'center' }, switchOn: { backgroundColor: '#176b5b' }, knob: { width: 18, height: 18, borderRadius: 10, backgroundColor: '#fff' }, knobOn: { alignSelf: 'flex-end' }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 13, marginBottom: 6 }, choice: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: '#f2f5f2', borderWidth: 1, borderColor: '#e7ece8' }, choiceOn: { backgroundColor: '#e3efe8', borderColor: '#b8d1c3' }, choiceText: { color: '#637268', fontSize: 11, fontWeight: '600' }, choiceTextOn: { color: '#176b5b' }, deviceActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, secondaryButton: { alignSelf: 'flex-start', paddingHorizontal: 13, paddingVertical: 10, borderRadius: 11, backgroundColor: '#edf4ef', marginTop: 11 }, secondaryText: { color: '#176b5b', fontSize: 11, fontWeight: '700' }, removeButton: { paddingHorizontal: 13, paddingVertical: 10, borderRadius: 11, backgroundColor: '#fff0ed', marginTop: 11 }, removeText: { color: '#a44c40', fontSize: 11, fontWeight: '700' }, saveButton: { minHeight: 48, justifyContent: 'center', alignItems: 'center', backgroundColor: '#176b5b', borderRadius: 13, marginTop: 16 }, saveText: { color: '#fff', fontSize: 12, fontWeight: '700' }, disabled: { opacity: 0.55 }, state: { minHeight: 180, justifyContent: 'center', alignItems: 'center' } });
