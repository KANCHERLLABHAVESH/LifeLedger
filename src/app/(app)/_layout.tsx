import { Stack } from 'expo-router';
import ResponsiveAppShell from '../../components/responsive-app-shell';
import { RegionalSettingsProvider } from '@/lib/settings/regional';
import { useAppTheme } from '@/lib/settings/theme';

// Access is controlled by Stack.Protected in src/app/_layout.tsx.
export default function ProtectedLayout() {
  const { colors } = useAppTheme();
  return <RegionalSettingsProvider><ResponsiveAppShell><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} /></ResponsiveAppShell></RegionalSettingsProvider>;
}
