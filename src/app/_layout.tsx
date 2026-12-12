import { Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useEffect } from 'react';

import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { watchWebPushSubscriptionRefresh } from '@/lib/notifications/registration';

function RootNavigator() {
  const { session, loading } = useAuth();

  useEffect(() => {
    const webSubscriptionWatcher = watchWebPushSubscriptionRefresh();
    return () => {
      webSubscriptionWatcher?.remove();
    };
  }, []);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  const signedIn = Boolean(session);
  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* Protected routes: only reachable with a session. */}
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      {/* Sign-in routes: only reachable without a session. */}
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      {/* Deep-link target for lifeledger://auth/callback; reachable in both states. */}
      <Stack.Screen name="auth/callback" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
