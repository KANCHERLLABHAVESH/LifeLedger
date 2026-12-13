import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Badge, Button, Card, Icon, Notice, PageHeader, ScrollScreen, SkeletonList, StateView } from '@/src/components/ui';
import { radius, space, type, webTransition } from '@/lib/ui/tokens';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getUnreadNotificationCount, listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationLog } from '@/lib/supabase/services/notifications';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';

export default function NotificationsScreen() {
  const { colors } = useAppTheme();
  const regional = useRegionalSettings();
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

  return <ScrollScreen maxWidth={850}>
    <PageHeader eyebrow="Account" title="Notifications" subtitle={unread ? `${unread} unread` : 'You are all caught up.'}
      actions={<>
        {unread > 0 ? <Button variant="ghost" icon="checkmark-done" label="Mark all as read" onPress={() => void markAll()} /> : null}
        <Button variant="secondary" icon="options-outline" label="Preferences" onPress={() => router.push('/(app)/notification-preferences')} />
      </>} />
    {loading ? <SkeletonList rows={4} label="Loading your notification history" />
      : error ? <Card><StateView kind="error" title="Notifications unavailable" message={error} actionLabel="Try again" onAction={() => void load()} /></Card>
      : items.length ? <View style={styles.list}>{items.map((item) => {
        const pushed = item.channels.some((channel) => channel === 'native_push' || channel === 'web_push');
        const reminder = item.reminder_type.replaceAll('_', ' ');
        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.read_at ? '' : 'Unread. '}${item.title ?? 'Warranty reminder'}`} onPress={() => void open(item)}
          style={(state) => { const hovered = (state as { hovered?: boolean }).hovered; return [styles.card, webTransition, { backgroundColor: colors.surface, borderColor: hovered || state.pressed ? colors.borderStrong : colors.border }]; }}>
          <View style={[styles.icon, { backgroundColor: item.read_at ? colors.surfaceMuted : colors.primarySoft }]}><Icon name={item.read_at ? 'notifications-outline' : 'notifications'} size={18} color={item.read_at ? colors.textMuted : colors.primary} /></View>
          <View style={styles.copy}>
            <View style={styles.cardTop}>
              <Text numberOfLines={2} style={[type.label, styles.flex, { color: colors.text, fontWeight: item.read_at ? '600' : '700' }]}>{item.title ?? 'Warranty reminder'}</Text>
              {!item.read_at ? <View style={[styles.dot, { backgroundColor: colors.primary }]} /> : null}
            </View>
            <Text style={[type.body, { color: colors.textMuted, marginTop: 2 }]}>{item.body ?? `Warranty reminder · ${reminder}`}</Text>
            <View style={styles.meta}>
              <Text style={[type.caption, { color: colors.textSubtle }]}>{regional.formatDateTime(item.sent_at ?? item.scheduled_at)}</Text>
              <Badge label={reminder.charAt(0).toUpperCase() + reminder.slice(1)} tone="neutral" />
              <Badge label={pushed ? 'Sent to push provider' : 'In-app'} tone={pushed ? 'info' : 'neutral'} icon={pushed ? 'phone-portrait-outline' : 'albums-outline'} />
            </View>
          </View>
        </Pressable>;
      })}</View>
      : <Card><StateView kind="empty" icon="notifications-off-outline" title="No notifications yet" message="Warranty reminders and updates will appear here." actionLabel="Set preferences" onAction={() => router.push('/(app)/notification-preferences')} /></Card>}
    {!loading && !error && items.length ? <Notice tone="info" message="Tap a reminder to open its warranty. Opening a notification marks it as read." /> : null}
  </ScrollScreen>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  list: { gap: space.sm, marginBottom: space.lg },
  card: { flexDirection: 'row', gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.sm },
});
