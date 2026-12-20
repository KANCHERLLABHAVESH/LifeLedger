import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { markNotificationRead, registerDeviceToken, removeDeviceToken, type DevicePlatform } from '@/lib/supabase/services/notifications';
import { getPermissionState } from './permission';
import { isExpoPushToken } from './delivery';
import { publicEnvironment } from '@/lib/config/public-environment';

const DEVICE_KEY = 'lifeledger-notification-token';
export type PermissionResult = { ok: boolean; message: string; platform: DevicePlatform | null };

async function saveToken(value: string): Promise<void> {
  if (Platform.OS !== 'web') await SecureStore.setItemAsync(DEVICE_KEY, value);
}
async function getSavedToken(): Promise<string | null> {
  return Platform.OS === 'web' ? null : SecureStore.getItemAsync(DEVICE_KEY);
}
async function clearSavedToken(): Promise<void> {
  if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(DEVICE_KEY);
}

async function saveRegisteredToken(platform: DevicePlatform, token: string): Promise<void> {
  const previous = await getSavedToken();
  if (previous) {
    const delimiter = previous.indexOf('|');
    const previousPlatform = previous.slice(0, delimiter);
    const previousToken = previous.slice(delimiter + 1);
    if (previousPlatform === platform && previousToken !== token) await removeDeviceToken(previousToken);
  }
  await saveToken(`${platform}|${token}`);
}

function decodeVapidKey(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = typeof atob === 'function' ? atob(normalized) : '';
  const bytes = new Uint8Array(new ArrayBuffer(decoded.length));
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index);
  return bytes;
}

/** Android channel used by reminder pushes (the server sends `channelId: 'default'`). */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', { name: 'Warranty reminders', importance: AndroidImportance.DEFAULT });
}

let foregroundConfigured = false;
/**
 * Shows reminders that arrive while the app is open (Android/iOS). Without a handler, expo-notifications
 * drops foreground notifications silently. Safe to call more than once; does nothing on web, where the
 * service worker displays notifications.
 */
export function configureForegroundNotifications(): void {
  if (foregroundConfigured || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
  foregroundConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export async function registerForNotifications(): Promise<PermissionResult> {
  if (Platform.OS === 'web') return registerWebPush();
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return { ok: false, message: 'Notifications are not supported on this platform.', platform: null };

  // Android 13+ only shows the POST_NOTIFICATIONS prompt once a notification channel exists.
  await ensureAndroidChannel();
  const permission = await Notifications.getPermissionsAsync();
  const requested = permission.granted || !permission.canAskAgain ? permission : await Notifications.requestPermissionsAsync();
  if (!requested.granted) return { ok: false, message: 'Notification permission is off. Allow notifications for LifeLedger in device settings.', platform: Platform.OS };

  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return { ok: false, message: 'Native push needs an EAS project ID before a push token can be registered.', platform: Platform.OS };
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!isExpoPushToken(data)) return { ok: false, message: 'The device returned an unexpected push token. Please try again.', platform: Platform.OS };
    const result = await registerDeviceToken(Platform.OS, data);
    if (result.error) return { ok: false, message: result.error, platform: Platform.OS };
    await saveRegisteredToken(Platform.OS, data);
    return { ok: true, message: 'This device is registered for reminders.', platform: Platform.OS };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not register this device.', platform: Platform.OS };
  }
}

async function registerWebPush(): Promise<PermissionResult> {
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported) {
    return { ok: false, message: 'This browser does not support Web Push notifications.', platform: 'web' };
  }
  const publicKey = publicEnvironment?.webPushVapidPublicKey;
  if (!publicKey) return { ok: false, message: 'Web Push is not configured yet. The public VAPID key is missing.', platform: 'web' };
  const state = getPermissionState({ supported, secure: window.isSecureContext, permission: Notification.permission, configured: true });
  if (state === 'insecure') return { ok: false, message: 'Browser notifications require HTTPS or localhost.', platform: 'web' };
  if (state === 'not_configured') return { ok: false, message: 'Web Push is not configured yet. The public VAPID key is missing.', platform: 'web' };
  if (state === 'denied') return { ok: false, message: 'Browser notification permission was denied. Change it in browser settings to enable push.', platform: 'web' };
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, message: 'Browser notification permission was denied.', platform: 'web' };
  try {
    await navigator.serviceWorker.register('/lifeledger-push-sw.js');
    // Subscribing before the worker is active fails in Chrome ("no active Service Worker").
    const worker = await navigator.serviceWorker.ready;
    const manager = worker.pushManager;
    const subscription = await manager.getSubscription() ?? await manager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeVapidKey(publicKey) });
    const token = JSON.stringify(subscription.toJSON());
    const result = await registerDeviceToken('web', token);
    if (result.error) return { ok: false, message: result.error, platform: 'web' };
    await saveRegisteredToken('web', token);
    return { ok: true, message: 'This browser is registered for reminders.', platform: 'web' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not register this browser.', platform: 'web' };
  }
}

export async function unregisterCurrentDevice(): Promise<{ error: string | null }> {
  let platform: DevicePlatform;
  let token: string;
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return { error: null };
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return { error: null };
    platform = 'web';
    token = JSON.stringify(subscription.toJSON());
  } else {
    const saved = await getSavedToken();
    if (!saved) return { error: null };
    const delimiter = saved.indexOf('|');
    platform = saved.slice(0, delimiter) as DevicePlatform;
    token = saved.slice(delimiter + 1);
  }
  const removed = await removeDeviceToken(token);
  let browserError: string | null = null;
  if (platform === 'web' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      await registration?.pushManager.getSubscription().then((subscription) => subscription?.unsubscribe());
    } catch { browserError = 'Browser subscription could not be revoked.'; }
  }
  if (!removed.error) await clearSavedToken();
  return { error: removed.error ?? browserError };
}

export function watchNativePushTokenRefresh(): { remove: () => void } | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  const platform = Platform.OS;
  const syncCurrentToken = async () => {
    // Only keep an opted-in device's token current. "Unregister this device" clears the saved token,
    // so without this check the next app launch would silently register the device again.
    if (!(await getSavedToken())) return;
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    await ensureAndroidChannel();
    const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
    if (!projectId) return;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!isExpoPushToken(data)) return;
    const result = await registerDeviceToken(platform, data);
    if (!result.error) await saveRegisteredToken(platform, data);
  };
  void syncCurrentToken().catch(() => undefined);
  // addPushTokenListener throws in Expo Go on Android (SDK 53+ removed remote push there). That must
  // not take down the whole app shell, which calls this from an effect: degrade to no watcher. A
  // development or production build registers the listener normally.
  let subscription: { remove: () => void };
  try {
    subscription = Notifications.addPushTokenListener(async () => {
      try { await syncCurrentToken(); }
      catch { /* next app foreground or settings visit can retry registration */ }
    });
  } catch {
    return null;
  }
  return { remove: () => subscription.remove() };
}

export function watchWebPushSubscriptionRefresh(): { remove: () => void } | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const onMessage = (event: MessageEvent) => {
    if (event.data?.type === 'lifeledger-push-subscription-change') {
      if (typeof event.data.oldSubscriptionToken === 'string') void removeDeviceToken(event.data.oldSubscriptionToken);
      void registerWebPush();
    } else if (event.data?.type === 'lifeledger-notification-open' && typeof event.data.notificationId === 'string') {
      void markNotificationRead(event.data.notificationId);
    }
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  return { remove: () => navigator.serviceWorker.removeEventListener('message', onMessage) };
}
