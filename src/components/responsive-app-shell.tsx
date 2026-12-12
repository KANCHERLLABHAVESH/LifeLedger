import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { showMessage } from '@/lib/platform/feedback';
import { signOut } from '@/lib/supabase/auth';
import { getUnreadNotificationCount, markNotificationRead } from '@/lib/supabase/services/notifications';
import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { watchNativePushTokenRefresh } from '@/lib/notifications/registration';

export default function ResponsiveAppShell({ children }: { children: import('react').ReactNode }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  const showSidebar = Platform.OS === 'web' && width >= 1050;

  useEffect(() => {
    let active = true;
    void getUnreadNotificationCount().then((result) => { if (active && result.data !== null) setUnread(result.data); });
    return () => { active = false; };
  }, [pathname]);
  useEffect(() => {
    // Native only: web notification clicks are handled by the service worker, and these
    // expo-notifications APIs are not available in browsers.
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    const tokenRefresh = watchNativePushTokenRefresh();
    let handledResponse: string | null = null;
    const openResponse = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data as { warrantyId?: unknown; notificationId?: unknown };
      const responseId = response.notification.request.identifier;
      if (handledResponse === responseId || typeof data.warrantyId !== 'string') return;
      handledResponse = responseId;
      if (typeof data.notificationId === 'string') void markNotificationRead(data.notificationId);
      router.push({ pathname: '/(app)/warranty/[id]', params: { id: data.warrantyId } });
      void Notifications.clearLastNotificationResponseAsync();
    };
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      openResponse(response);
    });
    // The tap that launched the app: handle it once, then clear it so a later sign-in does not reopen it.
    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) openResponse(response);
    }).catch(() => { /* no launch notification to handle */ });
    return () => { subscription.remove(); tokenRefresh?.remove(); };
  }, [router]);

  async function handleSignOut() {
    try {
      const result = await signOut();
      if (result.error) showMessage('Could not sign out', result.error);
      else if (result.warning) showMessage('Signed out', result.warning);
    } catch (cause) {
      showMessage('Could not sign out', cause instanceof Error ? cause.message : 'Please try again.');
    }
  }

  return (
    <View style={[styles.shell, showSidebar && styles.wideShell]}>
      {showSidebar && <View style={styles.sidebar}>
        <View><Text style={styles.brand}>LIFELEDGER</Text><Text style={styles.subBrand}>Your personal archive</Text></View>
        <View style={styles.navigation}>
          <Pressable accessibilityRole="button" onPress={() => router.replace('/(app)')} style={styles.link}><Text style={styles.linkText}>Overview</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/documents')} style={styles.link}><Text style={styles.linkText}>Documents and search</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/coverage')} style={styles.link}><Text style={styles.linkText}>Warranty dashboard</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/products')} style={styles.link}><Text style={styles.linkText}>Products</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/warranties')} style={styles.link}><Text style={styles.linkText}>Warranties</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Notifications, ${unread} unread`} onPress={() => router.push('/(app)/notifications')} style={styles.link}><Text style={styles.linkText}>Notifications{unread ? `  (${unread})` : ''}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/notification-preferences')} style={styles.link}><Text style={styles.linkText}>Notification preferences</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/new-document')} style={styles.link}><Text style={styles.linkText}>＋  Add a document</Text></Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => void handleSignOut()} style={styles.signOut}><Text style={styles.signOutText}>Sign out</Text></Pressable>
      </View>}
      <View style={styles.main}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: '#f5f7f3' }, wideShell: { flexDirection: 'row' },
  sidebar: { width: 250, paddingHorizontal: 24, paddingTop: 34, paddingBottom: 24, backgroundColor: '#edf2ed', borderRightWidth: 1, borderRightColor: '#e1e8e2' },
  brand: { color: '#176b5b', fontSize: 14, fontWeight: '900', letterSpacing: 2.4 }, subBrand: { color: '#87938b', marginTop: 6, fontSize: 11 },
  navigation: { marginTop: 62, gap: 10 }, activeLink: { paddingHorizontal: 13, paddingVertical: 14, borderRadius: 13, backgroundColor: '#dcebe2' }, activeLinkText: { color: '#176b5b', fontWeight: '700', fontSize: 13 }, link: { paddingHorizontal: 13, paddingVertical: 14 }, linkText: { color: '#64756b', fontWeight: '600', fontSize: 13 },
  signOut: { marginTop: 'auto', paddingVertical: 13 }, signOutText: { color: '#7c8980', fontSize: 13, fontWeight: '600' }, main: { flex: 1, minWidth: 0 },
});
