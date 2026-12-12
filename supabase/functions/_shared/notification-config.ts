import { notificationEnvironment, supabaseServerEnvironment } from './server-environment.ts';

export type NotificationServerConfig = {
  cronSecret: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  expoAccessToken: string | null;
  webPushVapidKeysJson: string | null;
  webPushVapidSubject: string | null;
};

export function loadNotificationServerConfig(): { config: NotificationServerConfig | null; missing: string[] } {
  const supabase = supabaseServerEnvironment();
  const notification = notificationEnvironment();
  const missing: string[] = [];
  if (!notification.cronSecret) missing.push('cronSecret');
  if (!supabase) missing.push('supabaseUrl', 'serviceRoleKey');
  if (!supabase || !notification.cronSecret) return { config: null, missing };
  return {
    config: {
      cronSecret: notification.cronSecret,
      supabaseUrl: supabase.url,
      serviceRoleKey: supabase.serviceRoleKey,
      expoAccessToken: notification.expoAccessToken,
      webPushVapidKeysJson: notification.webPushVapidKeysJson,
      webPushVapidSubject: notification.webPushVapidSubject,
    },
    missing: [],
  };
}
