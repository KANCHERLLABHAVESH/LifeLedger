import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useEffect, useMemo } from 'react';

import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { BrandMark } from '@/src/components/ui';
import { ThemeProvider, useAppTheme } from '@/lib/settings/theme';
import { configureForegroundNotifications, watchWebPushSubscriptionRefresh } from '@/lib/notifications/registration';

// Native only (no-op on web): show reminders that arrive while the app is open.
configureForegroundNotifications();

function RootNavigator() {
  const { session, loading } = useAuth();
  const { colors, resolved } = useAppTheme();
  // The navigator paints its own container and card backgrounds; without this it stays light grey in dark mode.
  const navigationTheme = useMemo(() => {
    const base = resolved === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, dark: resolved === 'dark', colors: { ...base.colors, primary: colors.primary, background: colors.background, card: colors.surface, text: colors.text, border: colors.border, notification: colors.danger } };
  }, [resolved, colors]);

  useEffect(() => {
    const webSubscriptionWatcher = watchWebPushSubscriptionRefresh();
    return () => {
      webSubscriptionWatcher?.remove();
    };
  }, []);

  if (loading) {
    return (
      <View accessibilityLabel="Loading LifeLedger" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, backgroundColor: colors.background }}>
        <BrandMark size={52} />
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const signedIn = Boolean(session);
  return (
    <NavigationThemeProvider value={navigationTheme}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      {/* Protected routes: only reachable with a session. */}
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
        {/* Web admin console: role is verified by the server inside src/app/admin/_layout.tsx and every admin RPC. */}
        <Stack.Screen name="admin" />
      </Stack.Protected>
      {/* Sign-in routes: only reachable without a session. */}
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      {/* Deep-link target for lifeledger://auth/callback; reachable in both states. */}
      <Stack.Screen name="auth/callback" />
    </Stack>
    </NavigationThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <RootNavigator />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
