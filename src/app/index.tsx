import { Redirect } from 'expo-router';

import { useAuth } from '@/lib/auth/auth-provider';

export default function IndexRoute() {
  const { session } = useAuth();
  return <Redirect href={session ? '/(app)' : '/(auth)/sign-in'} />;
}
