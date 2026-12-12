export type PermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'insecure' | 'not_configured';

export function getPermissionState(input: { supported: boolean; secure: boolean; permission: string; configured: boolean }): PermissionState {
  if (!input.supported) return 'unsupported';
  if (!input.secure) return 'insecure';
  if (!input.configured) return 'not_configured';
  if (input.permission === 'granted') return 'granted';
  if (input.permission === 'denied') return 'denied';
  return 'prompt';
}
