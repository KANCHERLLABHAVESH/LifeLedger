# Platform support

LifeLedger targets Android, iOS, and Web from one Expo Router codebase. The web export uses Metro and static output. Use a host that serves the generated static route files and preserves `/auth/callback` deep links.

## Authentication redirects

- Android and iOS use `lifeledger://auth/callback`.
- Web uses the current origin plus `/auth/callback`, such as `http://localhost:8081/auth/callback` during local development or `https://your-domain.example/auth/callback` in production.
- Add each exact local and production callback URL to Supabase Auth's redirect URL allowlist. Email confirmation, password recovery, and Google OAuth all use the platform-specific callback.
- Web OAuth uses a top-level browser redirect. Native OAuth uses Expo's browser auth session.

Native sessions use Expo SecureStore backed by Android Keystore/iOS Keychain. Browsers use Supabase's browser-compatible `localStorage` persistence so sessions can survive browser restarts. Browser storage is accessible to same-origin JavaScript; production web hosting should use HTTPS, a restrictive Content Security Policy, and careful XSS prevention.

## Document files

Android and iOS use Expo's native image and document pickers and read local file URIs through Expo FileSystem. Web uses the browser `File` returned by the picker and reads its bytes directly. All platforms apply the same 20 MiB and signature checks before upload, and all uploads remain in the private `lifeledger-documents` bucket under the authenticated user's folder. Previews use short-lived signed URLs. HEIC display depends on platform/browser decoder support; when image rendering fails, the detail screen offers the private original file link.

Browser camera capture depends on the browser's camera support and secure context; the form reports picker/permission errors. Web hosting must serve the app over HTTPS for camera access outside localhost.

## Notifications

The database contains notification preference and log tables, but this project does not yet include notification delivery or an Expo Notifications client. No notification behavior is enabled on any platform.
