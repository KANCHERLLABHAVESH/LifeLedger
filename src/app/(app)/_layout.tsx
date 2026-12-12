import { Stack } from 'expo-router';
import ResponsiveAppShell from '../../components/responsive-app-shell';

// Access is controlled by Stack.Protected in src/app/_layout.tsx.
export default function ProtectedLayout() {
  return <ResponsiveAppShell><Stack screenOptions={{ headerShown: false }} /></ResponsiveAppShell>;
}
