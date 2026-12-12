import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AUTH_CALLBACK_URL, exchangeCallbackCode, getAuthCallbackUrl, parseCallbackUrl } from '../auth-callback';
import { requestPasswordReset, signInWithGoogle, updatePassword } from '../auth';

const mockSignInWithOAuth = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockExchangeCodeForSession = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOpenAuthSessionAsync = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockResetPasswordForEmail = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateUser = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('../client', () => ({
  supabaseConfigError: null,
  supabase: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
      exchangeCodeForSession: (...args: unknown[]) => mockExchangeCodeForSession(...args),
      resetPasswordForEmail: (...args: unknown[]) => mockResetPasswordForEmail(...args),
      updateUser: (...args: unknown[]) => mockUpdateUser(...args),
    },
  },
}));

jest.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuthSessionAsync(...args),
}));

const PROVIDER_URL = 'https://example.supabase.co/auth/v1/authorize?provider=google';
const session = { user: { id: 'u1' }, session: { access_token: 't' } };

beforeEach(() => {
  jest.clearAllMocks();
  mockSignInWithOAuth.mockResolvedValue({ data: { url: PROVIDER_URL, provider: 'google' }, error: null });
});

describe('AUTH_CALLBACK_URL', () => {
  it('is exactly the URL registered in Supabase', () => {
    expect(AUTH_CALLBACK_URL).toBe('lifeledger://auth/callback');
  });

  it('uses the scheme configured in app.json', () => {
    const { expo } = require('../../../app.json');
    expect(AUTH_CALLBACK_URL.startsWith(`${expo.scheme}://`)).toBe(true);
  });
});

describe('getAuthCallbackUrl', () => {
  it('uses the native app callback on Android and iOS', () => {
    expect(getAuthCallbackUrl('android')).toBe('lifeledger://auth/callback');
    expect(getAuthCallbackUrl('ios')).toBe('lifeledger://auth/callback');
  });

  it('uses the current web origin and callback route', () => {
    expect(getAuthCallbackUrl('web', 'https://lifeledger.example/')).toBe('https://lifeledger.example/auth/callback');
  });
});

describe('parseCallbackUrl', () => {
  it('reads the PKCE code', () => {
    expect(parseCallbackUrl('lifeledger://auth/callback?code=abc123')).toEqual({ kind: 'code', code: 'abc123' });
  });

  it('prefers a provider error over a code', () => {
    expect(parseCallbackUrl('lifeledger://auth/callback?error=access_denied&error_description=User+denied+access')).toEqual({
      kind: 'error',
      message: 'User denied access',
    });
  });

  it('reads errors from the URL fragment', () => {
    expect(parseCallbackUrl('lifeledger://auth/callback#error=server_error')).toEqual({ kind: 'error', message: 'server_error' });
  });

  it('reports an empty callback', () => {
    expect(parseCallbackUrl('lifeledger://auth/callback')).toEqual({ kind: 'empty' });
  });
});

describe('signInWithGoogle', () => {
  it('requests a PKCE URL without auto-redirect, using the exact callback URL', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type: 'cancel' });

    await signInWithGoogle();

    expect(mockSignInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'lifeledger://auth/callback', skipBrowserRedirect: true },
    });
    expect(mockOpenAuthSessionAsync).toHaveBeenCalledWith(PROVIDER_URL, 'lifeledger://auth/callback');
  });

  it('exchanges the returned code for a session', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'lifeledger://auth/callback?code=code-1' });
    mockExchangeCodeForSession.mockResolvedValue({ data: session, error: null });

    await expect(signInWithGoogle()).resolves.toEqual({ error: null });
    expect(mockExchangeCodeForSession).toHaveBeenCalledWith('code-1');
  });

  it.each(['cancel', 'dismiss'])('treats %s as a cancellation, not an error', async (type) => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type });

    await expect(signInWithGoogle()).resolves.toEqual({ error: null, cancelled: true });
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('surfaces a provider error from the callback', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: 'lifeledger://auth/callback?error=access_denied&error_description=Access+denied',
    });

    await expect(signInWithGoogle()).resolves.toEqual({ error: 'Access denied' });
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('surfaces a Supabase error before opening the browser', async () => {
    mockSignInWithOAuth.mockResolvedValue({ data: { url: null }, error: { message: 'Provider is not enabled' } });

    await expect(signInWithGoogle()).resolves.toEqual({ error: 'Provider is not enabled' });
    expect(mockOpenAuthSessionAsync).not.toHaveBeenCalled();
  });

  it('surfaces a failed code exchange', async () => {
    mockOpenAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'lifeledger://auth/callback?code=code-2' });
    mockExchangeCodeForSession.mockResolvedValue({ data: { user: null, session: null }, error: { message: 'invalid flow state' } });

    await expect(signInWithGoogle()).resolves.toEqual({ error: 'invalid flow state' });
  });
});

describe('exchangeCallbackCode', () => {
  it('exchanges a code only once when the callback arrives twice', async () => {
    mockExchangeCodeForSession.mockResolvedValue({ data: session, error: null });

    const [first, second] = await Promise.all([exchangeCallbackCode('dup'), exchangeCallbackCode('dup')]);

    expect(first).toEqual(second);
    expect(mockExchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('flags password-recovery links', async () => {
    mockExchangeCodeForSession.mockResolvedValue({ data: { ...session, redirectType: 'recovery' }, error: null });

    await expect(exchangeCallbackCode('recovery-code')).resolves.toEqual({ error: null, isPasswordRecovery: true });
  });
});

describe('password recovery', () => {
  it('sends reset emails to the shared callback URL', async () => {
    mockResetPasswordForEmail.mockResolvedValue({ error: null });
    await expect(requestPasswordReset('person@example.com')).resolves.toEqual({ error: null });
    expect(mockResetPasswordForEmail).toHaveBeenCalledWith('person@example.com', { redirectTo: AUTH_CALLBACK_URL });
  });

  it('updates the password using the exchanged recovery session', async () => {
    mockUpdateUser.mockResolvedValue({ error: null });
    await expect(updatePassword('a-new-password')).resolves.toEqual({ error: null });
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'a-new-password' });
  });
});
