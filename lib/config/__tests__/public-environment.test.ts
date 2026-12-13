import { describe, expect, it } from '@jest/globals';
import { normalizeSupabaseUrl, validatePublicEnvironment } from '../public-environment';

describe('public environment validation', () => {
  const required = { supabaseUrl: 'https://lifeledger.example.supabase.co', supabasePublishableKey: 'sb_publishable_placeholder' };

  it('normalises a Supabase URL copied with an API path (regression: /rest/v1/ in .env broke every request)', () => {
    expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1/')).toBe('https://abc.supabase.co');
    expect(normalizeSupabaseUrl('https://abc.supabase.co/rest/v1')).toBe('https://abc.supabase.co');
    expect(normalizeSupabaseUrl('https://abc.supabase.co/auth/v1/')).toBe('https://abc.supabase.co');
    expect(normalizeSupabaseUrl('https://abc.supabase.co/')).toBe('https://abc.supabase.co');
    expect(normalizeSupabaseUrl('https://abc.supabase.co')).toBe('https://abc.supabase.co');
    expect(normalizeSupabaseUrl('http://localhost:54321')).toBe('http://localhost:54321');
    expect(normalizeSupabaseUrl('https://proxy.example.com/supabase/')).toBe('https://proxy.example.com/supabase');
    expect(validatePublicEnvironment({ ...required, supabaseUrl: 'https://abc.supabase.co/rest/v1/' }).environment?.supabaseUrl).toBe('https://abc.supabase.co');
  });

  it('reports missing required settings with a safe message', () => {
    const result = validatePublicEnvironment({});
    expect(result.environment).toBeNull();
    expect(result.error).toMatch(/Set EXPO_PUBLIC_SUPABASE_URL/);
  });

  it('accepts missing optional Web Push and web origin settings', () => {
    expect(validatePublicEnvironment(required)).toMatchObject({
      environment: { ...required, webPushVapidPublicKey: null },
      webUrl: null,
      error: null,
    });
  });

  it('rejects unsafe URLs and malformed optional VAPID keys', () => {
    expect(validatePublicEnvironment({ ...required, supabaseUrl: 'http://api.example.com' }).error)
      .toMatch(/EXPO_PUBLIC_SUPABASE_URL/);
    expect(validatePublicEnvironment({ ...required, webPushVapidPublicKey: 'not-a-vapid-key' }).error)
      .toMatch(/VAPID public key/);
    expect(validatePublicEnvironment({ ...required, webUrl: 'javascript:alert(1)' }).error)
      .toMatch(/EXPO_PUBLIC_WEB_URL/);
  });

  it('returns only public configuration and never includes the supplied key in an error', () => {
    const marker = 'private-test-marker';
    const result = validatePublicEnvironment({ ...required, supabaseUrl: marker });
    expect(result.error).not.toContain(marker);
    expect(result.environment).toBeNull();
  });
});
