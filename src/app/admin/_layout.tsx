import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { adminAccess } from '@/lib/admin/model';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getMyRole, type AppRole } from '@/lib/supabase/services/roles';
import { useAppTheme } from '@/lib/settings/theme';
import { AdminShell } from '@/src/components/admin/admin-shell';
import { Card, Screen, StateView } from '@/src/components/ui';

/**
 * Web admin console. Reachable only with a session (Stack.Protected in src/app/_layout.tsx) and shown
 * only after the server's get_my_role() returns 'admin'. This gate decides what to render; it is not
 * the security boundary. Every admin RPC re-checks public.is_admin() on the server, so a user who
 * bypasses this screen still receives no data.
 */
export default function AdminLayout() {
  const { session } = useAuth();
  const { colors } = useAppTheme();
  const router = useRouter();
  const userId = session?.user.id ?? null;
  const [checked, setChecked] = useState<{ userId: string; role: AppRole } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || !userId) return;
    let alive = true;
    // getMyRole fails closed: any error yields 'user'.
    void getMyRole().then((result) => { if (alive) setChecked({ userId, role: result.data ?? 'user' }); });
    return () => { alive = false; };
  }, [userId]);

  const role = checked && checked.userId === userId ? checked.role : null;
  const access = adminAccess({ platform: Platform.OS, signedIn: Boolean(userId), role });
  const backToApp = () => router.replace('/(app)');

  if (access === 'allowed') {
    return <AdminShell><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} /></AdminShell>;
  }
  return <Screen>
    <View style={styles.center}>
      <Card style={styles.card}>
        {access === 'checking' ? <StateView kind="loading" title="Checking administrator access" />
          : access === 'web_only' ? <StateView kind="empty" icon="desktop-outline" title="Admin console is web-only" message="Open LifeLedger in a web browser to use the admin console." actionLabel="Back to LifeLedger" onAction={backToApp} />
            : access === 'signed_out' ? <StateView kind="empty" icon="log-in-outline" title="Sign in required" message="Sign in with an administrator account to continue." />
              : <StateView kind="error" icon="lock-closed-outline" title="Access denied" message="This account does not have administrator access. No admin data was loaded." actionLabel="Back to LifeLedger" onAction={backToApp} />}
      </Card>
    </View>
  </Screen>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 480 },
});
