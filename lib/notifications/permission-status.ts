import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { publicEnvironment } from '@/lib/config/public-environment';
import { getPermissionState, type PermissionState } from './permission';

export const PERMISSION_LABELS: Record<PermissionState, string> = {
  granted: 'Allowed on this device',
  denied: 'Blocked — change it in your device or browser settings',
  prompt: 'Not requested yet',
  unsupported: 'Not supported on this device or browser',
  insecure: 'Requires HTTPS',
  not_configured: 'Push is not configured for this build',
};

/** Reads the current notification permission without prompting the user. */
export async function getDeviceNotificationPermission(): Promise<PermissionState> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return 'unsupported';
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    return getPermissionState({
      supported,
      secure: window.isSecureContext,
      permission: supported ? Notification.permission : 'default',
      configured: Boolean(publicEnvironment?.webPushVapidPublicKey),
    });
  }
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return 'unsupported';
  try {
    const permission = await Notifications.getPermissionsAsync();
    return permission.granted ? 'granted' : permission.canAskAgain ? 'prompt' : 'denied';
  } catch { return 'unsupported'; }
}
