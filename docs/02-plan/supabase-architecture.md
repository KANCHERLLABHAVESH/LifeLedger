# LifeLedger Supabase architecture

## Scope

The mobile app uses the Supabase JavaScript client for Auth, Postgres through the Data API, and private Storage. The app has no server-side secret key. Edge Functions are reserved for privileged or scheduled work (notification delivery and future document processing); none are deployed in this foundation.

```text
Expo Router app
  ├─ Supabase Auth (PKCE; SecureStore session persistence)
  ├─ Postgres Data API ─ RLS on every public table
  └─ Private Storage bucket ─ user-id-prefixed object paths
       └─ future Edge Functions use server-side secrets and service role
```

`lib/supabase/client.ts` is the single typed client. It reports missing project variables and uses inert local placeholders so configuration errors can be shown in the UI without crashing at import. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the ignored local `.env` before connecting. Expo embeds `EXPO_PUBLIC_*` values in the app bundle, so only the publishable key belongs there. Auth sessions are persisted with `expo-secure-store` through a chunked adapter (`lib/supabase/secure-storage.ts`), and token refresh is paused while the app is backgrounded.

`lib/supabase/auth.ts` provides email/password registration and sign-in, password reset email, password update, sign-out, and Google OAuth with PKCE.

### Auth flow

- One redirect URL, `AUTH_CALLBACK_URL = 'lifeledger://auth/callback'` (`lib/supabase/auth-callback.ts`), is used for Google OAuth, email confirmation and password reset. It must match `expo.scheme` in `app.json`, the route `src/app/auth/callback.tsx`, and the Supabase redirect allowlist exactly.
- Google: `signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } })` returns the provider URL, `WebBrowser.openAuthSessionAsync` opens it, and the returned `code` is passed to `exchangeCodeForSession`. Closing the sheet returns `{ cancelled: true }`, not an error. Provider errors in the callback URL are shown to the user.
- On Android the redirect also arrives as a deep link to `/auth/callback`. Exchanges are shared per code, so a code is never used twice.
- Password reset links come back as a PKCE "recovery" flow; the callback screen sends the user to `/(app)/update-password`.
- `lib/auth/auth-provider.tsx` restores the stored session at launch and follows `onAuthStateChange`. `src/app/_layout.tsx` uses `Stack.Protected`: `(app)` needs a session, `(auth)` needs none, and `auth/callback` is reachable in both states.

### Android development build

Expo Go cannot receive `lifeledger://` links, so Google sign-in and email links must be tested in a development build (package `com.bhavesh.lifeledger`):

```bash
npx expo install expo-dev-client
npx expo run:android          # local build; needs Android Studio, SDK and a JDK 17+
# or in the cloud:
npx eas-cli@latest build --profile development --platform android
```

Email/password sign-in also works in Expo Go.

`lib/supabase/services/documents.ts` is an example service boundary for typed document queries, owner assignment, file validation, and short-lived signed URLs. Its RLS policies remain authoritative. Storage paths must start with `<auth.uid()>/`; do not accept another user's path from UI input.

## Local setup

1. Set the Supabase Project URL and publishable key in the local `.env` file.
2. Install packages with `npm install` (or `npm ci` once a lockfile exists).
3. Apply migrations with `npx supabase link --project-ref <project-ref>` followed by `npx supabase db push`, or paste the migration into the Supabase SQL editor in order.
4. Configure Auth redirect URLs and Google provider credentials in the dashboard.
5. Create an Android development build (see above) to test Google sign-in and email links.

No remote migration, bucket setup, or provider setup is considered complete until it has been run and verified against the project.
