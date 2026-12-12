type PublicEnvironment = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  webPushVapidPublicKey: string | null;
};
type PublicEnvironmentInput = {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  webPushVapidPublicKey?: string;
  webUrl?: string;
};
type PublicEnvironmentResult = {
  environment: PublicEnvironment | null;
  webUrl: string | null;
  error: string | null;
};

function readRequired(value: string | undefined): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function validHttpsOrLocalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch { return false; }
}

/** Validate only the intentionally public client configuration; never reads private values. */
export function validatePublicEnvironment(input: PublicEnvironmentInput): PublicEnvironmentResult {
  const supabaseUrl = readRequired(input.supabaseUrl);
  const supabasePublishableKey = readRequired(input.supabasePublishableKey);
  const webPushVapidPublicKey = readRequired(input.webPushVapidPublicKey);
  const webUrl = readRequired(input.webUrl);

  let error: string | null = null;
  if (!supabaseUrl || !supabasePublishableKey) {
    error = 'Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in the app environment.';
  } else if (!validHttpsOrLocalUrl(supabaseUrl)) {
    error = 'EXPO_PUBLIC_SUPABASE_URL must be an HTTPS URL, or a localhost URL for local development.';
  } else if (webPushVapidPublicKey && !/^[A-Za-z0-9_-]{87}=?$/.test(webPushVapidPublicKey)) {
    error = 'EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY must be a valid base64url VAPID public key.';
  } else if (webUrl && !validHttpsOrLocalUrl(webUrl)) {
    error = 'EXPO_PUBLIC_WEB_URL must be an HTTPS URL, or a localhost URL for local development.';
  }

  return {
    environment: error ? null : { supabaseUrl: supabaseUrl!, supabasePublishableKey: supabasePublishableKey!, webPushVapidPublicKey },
    webUrl,
    error,
  };
}

const validated = validatePublicEnvironment({
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
  supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  webPushVapidPublicKey: process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY,
  webUrl: process.env.EXPO_PUBLIC_WEB_URL,
});

export const publicWebUrl = validated.webUrl;
export const publicEnvironmentError = validated.error;
export const publicEnvironment = validated.environment;
