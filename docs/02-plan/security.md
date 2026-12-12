# Security model

## Database

RLS is enabled on all seven public tables. Every table except `notification_logs` has authenticated-only select, insert, update, and delete policies whose predicates compare `auth.uid()` to `id` (profiles) or `user_id` (all other records). Foreign keys that connect documents, products, warranties, and notification logs include `user_id`, so a valid row cannot point to another user's parent even if a client submits forged IDs.

`notification_logs` has only a select policy: reminder history is written by backend jobs using the service role (which bypasses RLS), so a client cannot forge "sent" records. `handle_new_user()` is `SECURITY DEFINER`, so `EXECUTE` is revoked from `public`, `anon` and `authenticated`; only the `auth.users` trigger runs it.

## Storage

The migration creates private bucket `lifeledger-documents`, limited to 20 MiB and JPEG, PNG, WebP, HEIC, and PDF MIME types. Object policies require the first path component to match `auth.uid()` for select, insert, update, and delete. The app creates signed URLs for at most one hour (five minutes by default); signed URLs are bearer links and should not be logged or persisted.

## Mobile secrets and sessions

The app may contain only the Supabase URL and publishable key. Never put a secret key, legacy `service_role` key, database password, Google client secret, or Edge Function secret in `EXPO_PUBLIC_*`, app config, or source control. Keep privileged credentials in Supabase Edge Function secrets. Native Auth sessions use Expo SecureStore (Android Keystore / iOS Keychain). SecureStore may reject values over ~2 KB and a Supabase session is usually larger, so `lib/supabase/secure-storage.ts` splits values into chunks (`<key>.0..n`, count in `<key>.n`); nothing is written to unencrypted storage. Tokens auto-refresh only while the app is in the foreground. Google OAuth credentials and redirect allowlists must be configured in the dashboard; no credentials are included here.

## Google OAuth

Google sign-in uses Supabase's hosted OAuth flow with PKCE. The Google **Web** client ID and secret are stored only in the Supabase dashboard; the app never sees them, and no Android OAuth client is needed for this browser-based flow. The PKCE code verifier is kept in SecureStore and each authorization code is exchanged exactly once. The only redirect URL is `lifeledger://auth/callback` (also used for email confirmation and password reset).

## Verification performed

The migration was applied to a throwaway local PostgreSQL 18 database with stub `auth`/`storage` schemas that imitate Supabase (not the real platform). With two users it confirmed: B sees 0 of A's rows and storage objects; B cannot update or delete A's rows or files; B cannot insert rows for A, link to A's documents, write notification logs, upload into A's folder, or use an unsupported file type; deleting an auth user cascades; RLS is enabled on all 7 tables. Re-verify on the real project after `supabase db push`.

## File validation limits

The client checks file signatures for JPEG, PNG, WebP, PDF, and HEIC-compatible ISO-BMFF brands in addition to checking MIME type, non-empty content, and the 20 MiB limit. The HEIC check distinguishes known HEIC brands from generic `mif1`, but it is not a complete container parser or image decoder. Client checks can be bypassed, and MIME labels remain untrusted. Any future server-side document processing should independently validate file signatures and safely parse/decode content before processing.
