# LifeLedger
Scan and securely store invoices, receipts, and documents. Use AI to extract details automatically, track product warranties and expiry dates, receive smart reminders, and quickly find important documents anytime. Save time and keep everything organised in one place.

## Supabase setup

LifeLedger uses Supabase Auth, Postgres with Row Level Security, and a private Storage bucket. The app only uses the Supabase publishable key; never add a secret or `service_role` key to the mobile project.

1. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in your local `.env` file from the Supabase project API settings. Keep `.env` out of Git. See [docs/environment-setup.md](docs/environment-setup.md) for every variable, Edge Function Secrets, EAS and Vercel.
2. Install dependencies with `npm install`.
3. Install/check SDK-compatible packages with `npx expo install --fix`.
4. Install the Supabase CLI and link your existing project: `npx supabase link --project-ref <project-ref>`.
5. Apply SQL migrations: `npx supabase db push`.
6. In Supabase Auth > URL Configuration, allow `lifeledger://auth/callback` for Android/iOS, `http://localhost:8081/auth/callback` for local Web, and `https://<your-web-domain>/auth/callback` for production Web. Enable Email and Google providers; the Google **Web** client ID/secret go only in the Supabase dashboard.
7. Run locally with `npx expo start --android`, `npx expo start --ios`, or `npx expo start --web`. Native OAuth requires a development build; Expo Go cannot receive `lifeledger://` links.
8. EAS development builds: `npx eas-cli@latest build --platform android --profile development` and `npx eas-cli@latest build --platform ios --profile development`. Production builds use the `production` profile in the same commands.
9. Export the static web app with `npx expo export --platform web`; deploy the generated `dist/` directory on HTTPS with routing that serves Expo Router's `/auth/callback` path.
10. Checks: `npm run typecheck`, `npm run lint`, `npm test -- --runInBand`.

See [Supabase architecture](docs/02-plan/supabase-architecture.md), [database schema](docs/02-plan/database-schema.md), [security model](docs/02-plan/security.md), and [platform support](docs/platform-support.md). Migration files document schema changes; this app does not apply them automatically.
