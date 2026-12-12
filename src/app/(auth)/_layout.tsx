import { Stack } from 'expo-router';

// Access is controlled by Stack.Protected in src/app/_layout.tsx.
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
