import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { useAuth } from '@/lib/auth/auth-provider';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getMyRole } from '@/lib/supabase/services/roles';
import { Notice } from '../ui';

/**
 * Web-only shortcut to the admin console, shown in Settings when the server reports the admin role.
 * Not part of the app navigation, and never rendered on Android or iOS. Hiding it is cosmetic: the
 * console and every admin RPC verify the role on the server.
 */
export function AdminConsoleEntry() {
  const { session } = useAuth();
  const router = useRouter();
  const userId = session?.user.id ?? null;
  const [adminFor, setAdminFor] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || !userId) return;
    let alive = true;
    void getMyRole().then((result) => { if (alive && result.data === 'admin') setAdminFor(userId); });
    return () => { alive = false; };
  }, [userId]);

  if (Platform.OS !== 'web' || !userId || adminFor !== userId) return null;
  return <Notice tone="info" icon="shield-half" message="You have administrator access." actionLabel="Open admin console" onAction={() => router.push('/admin')} />;
}
