import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getUnreadNotificationCount, listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationLog } from '@/lib/supabase/services/notifications';

export default function NotificationsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<NotificationLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const [result, unreadResult] = await Promise.all([listNotifications(), getUnreadNotificationCount()]);
    if (result.error) setError(result.error); else setItems(result.data ?? []);
    if (!unreadResult.error) setUnread(unreadResult.data ?? 0);
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function open(item: NotificationLog) {
    if (!item.read_at) {
      const result = await markNotificationRead(item.id);
      if (!result.error) setUnread((count) => Math.max(0, count - 1));
    }
    if (item.warranty_id) router.push({ pathname: '/(app)/warranty/[id]', params: { id: item.warranty_id } });
    void load();
  }
  async function markAll() {
    const result = await markAllNotificationsRead();
    if (result.error) setError(result.error); else { setItems((current) => current.map((item) => ({ ...item, read_at: new Date().toISOString() }))); setUnread(0); }
  }

  return <SafeAreaView edges={['top']} style={styles.screen}><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.header}><View><Text style={styles.eyebrow}>YOUR UPDATES</Text><Text style={styles.title}>Notifications</Text><Text style={styles.sub}>{unread ? `${unread} unread` : 'You are all caught up.'}</Text></View><Pressable accessibilityRole="button" onPress={() => router.push('/(app)/notification-preferences')} style={styles.settings}><Text style={styles.action}>Preferences</Text></Pressable></View>
    {unread > 0 ? <Pressable accessibilityRole="button" onPress={() => void markAll()} style={styles.markAll}><Text style={styles.action}>Mark all as read</Text></Pressable> : null}
    {loading ? <View style={styles.state}><ActivityIndicator color="#176b5b" /><Text style={styles.muted}>Loading your notification history…</Text></View> : error ? <View style={styles.state}><Text style={styles.problem}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void load()}><Text style={styles.action}>Try again</Text></Pressable></View> : items.length ? items.map((item) => <Pressable key={item.id} accessibilityRole="button" onPress={() => void open(item)} style={[styles.card, !item.read_at && styles.unread]}>
      <View style={styles.cardTop}><Text style={styles.cardTitle}>{item.title ?? 'Warranty reminder'}</Text><Text style={styles.date}>{new Date(item.sent_at ?? item.scheduled_at).toLocaleString()}</Text></View><Text style={styles.meta}>{item.reminder_type.replaceAll('_', ' ')}</Text><Text style={styles.body}>{item.body ?? `Warranty reminder · ${item.reminder_type.replaceAll('_', ' ')}`}</Text><Text style={styles.meta}>{item.channels.some((channel) => channel === 'native_push' || channel === 'web_push') ? 'Sent to push provider' : 'In-app notification'}</Text>
    </Pressable>) : <View style={styles.empty}><Text style={styles.emptyTitle}>No notifications yet</Text><Text style={styles.muted}>Warranty reminders and updates will appear here.</Text><Pressable accessibilityRole="button" onPress={() => router.push('/(app)/notification-preferences')} style={styles.button}><Text style={styles.buttonText}>Set preferences</Text></Pressable></View>}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { width: '100%', maxWidth: 850, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 40 }, header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 20, paddingBottom: 20 }, eyebrow: { color: '#688177', fontSize: 10, fontWeight: '800', letterSpacing: 1.6 }, title: { color: '#20332a', fontSize: 28, fontWeight: '700', marginTop: 5 }, sub: { color: '#748179', fontSize: 12, marginTop: 4 }, settings: { padding: 12 }, action: { color: '#176b5b', fontSize: 12, fontWeight: '700' }, markAll: { alignSelf: 'flex-end', padding: 10 }, card: { padding: 16, marginBottom: 9, borderRadius: 15, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e7ede8' }, unread: { borderLeftWidth: 4, borderLeftColor: '#176b5b' }, cardTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 }, cardTitle: { flex: 1, color: '#304238', fontSize: 14, fontWeight: '700' }, date: { color: '#839088', fontSize: 10 }, body: { color: '#66756c', fontSize: 12, lineHeight: 18, marginTop: 7 }, meta: { color: '#829087', fontSize: 10, marginTop: 9, textTransform: 'capitalize' }, state: { minHeight: 180, justifyContent: 'center', alignItems: 'center', gap: 12 }, empty: { alignItems: 'center', padding: 30, marginTop: 18, backgroundColor: '#fff', borderRadius: 16 }, emptyTitle: { color: '#304238', fontSize: 17, fontWeight: '700', marginBottom: 7 }, muted: { color: '#79877f', fontSize: 12, textAlign: 'center' }, problem: { color: '#a44c40', fontSize: 12, textAlign: 'center' }, button: { marginTop: 18, paddingHorizontal: 18, paddingVertical: 12, backgroundColor: '#176b5b', borderRadius: 12 }, buttonText: { color: '#fff', fontWeight: '700', fontSize: 12 } });
