# Environment setup

LifeLedger uses one local environment file: the repository root `.env`. The file is ignored by Git. Do not create or commit `.env.example`, `.env.local`, `.env.template`, or other environment copies. `.env` is not distributed with the repository; obtain settings from the relevant project owners and services.

## Variables

### Public app configuration

These settings are embedded into Android, iOS, and Web client bundles when their names begin with `EXPO_PUBLIC_`. Treat every value as public.

| Name | Required | Purpose and source |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | Yes | Project URL from Supabase project API settings. HTTPS in hosted environments; localhost is accepted for local development. |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key from project API settings. RLS must protect all user data. |
| `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | Web Push only | Public half of the VAPID key pair generated for this application. It may be shared with browsers. |
| `EXPO_PUBLIC_WEB_URL` | Optional | Canonical hosted web origin, used when constructing web auth callback URLs. |

The public settings are read and validated centrally in `lib/config/public-environment.ts`. Supabase URL and publishable key are required at runtime; Web Push and web origin are optional. Missing or malformed required app settings produce a safe configuration error without printing values.

`EAS_PROJECT_ID` is an optional, non-secret build-time setting read by `app.config.ts`. Supply it in the build environment to register Expo native push tokens. Obtain it from the Expo project. It is not an `EXPO_PUBLIC_*` variable and is not needed for Web-only development.

### Server-only credentials

Never prefix these with `EXPO_PUBLIC_`, and never place them in application source or client build settings.

| Name | Used by | Source |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Functions | Injected by Supabase locally or in the deployed Edge Function runtime. The service-role key is private and server-only. |
| `WARRANTY_REMINDER_CRON_SECRET` | Reminder function | High-entropy secret shared with the Supabase Vault cron request. |
| `WEB_PUSH_VAPID_KEYS_JSON`, `WEB_PUSH_VAPID_SUBJECT` | Reminder function | Private/public VAPID JWK pair and contact URI. The private JWK stays server-side. |
| `EXPO_ACCESS_TOKEN` | Reminder function | Optional Expo access token when Enhanced Push Security is enabled. |

OCR and invoice extraction need no credentials. Text is recognised on the device (Google ML Kit on Android/iOS, Tesseract.js and PDF.js in the browser), and invoice fields are parsed by the deterministic parser in `lib/invoice-parser/parser.ts`. The former `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_DOCUMENT_AI_*` and `VERTEX_AI_*` settings are no longer read anywhere. Do not configure them, and delete them from Edge Function Secrets if they were ever set.

`supabase/functions/_shared/server-environment.ts` is the single server-side reader. Edge Functions do not inherit the root `.env` when deployed. Set cloud values in **Supabase Dashboard → Edge Functions → Secrets** (or the Supabase secrets CLI). Do not upload the root `.env` wholesale. Local Edge Function serving can load the same root file with `supabase functions serve --env-file .env`; only add local server credentials there if needed, and keep them unprefixed. The file remains Git-ignored.

## Local development

1. Create the root `.env` locally and add the two required public Supabase variables. Add the optional Web Push public key and web origin only when using those features.
2. Keep private local function values unprefixed. Expo only bundles explicitly referenced `EXPO_PUBLIC_*` values, but never put private credentials under that prefix.
3. Start Expo with `npm run start`. For local Edge Functions, configure the local Supabase stack and use `supabase functions serve --env-file .env` as appropriate.
4. Confirm ignore policy without displaying the file: `git check-ignore -v .env`. Never use commands that print the file or environment values in logs.

## Android, iOS, and Web builds

Use the same public Supabase configuration across platforms. Configure it separately in the development, preview, and production environments of the chosen build host (for example EAS for native builds and the static hosting provider for Web). Public values are visible in each built app, even if a build service marks them as sensitive.

- **Android and iOS:** set `EAS_PROJECT_ID` in the build environment. Configure FCM v1 and APNs credentials through EAS, then produce a development or production build. Expo Go alone cannot verify remote push delivery, and it does not include the ML Kit text-recognition module used for on-device OCR.
- **Web:** run `npm run ocr:web-assets` before `expo start --web` or `expo export` (the `npm run web` and `npm run export:web` scripts do this). It copies the Tesseract.js worker, WebAssembly engine, English language data and PDF.js worker from `node_modules` into the Git-ignored `public/ocr/`, so browser OCR is self-hosted and contacts no CDN. Configure the optional VAPID public key, host the exported app over HTTPS, and serve `public/lifeledger-push-sw.js` at the origin root. Configure the deployed auth callback URL in Supabase Auth.
- **All platforms:** never add Supabase service-role, cron secret, Expo access token, or VAPID private key to build settings or client configuration.

## Supabase scheduler setup

The root `.env` does not configure cloud functions or schedules. First review and manually apply the ordered migrations listed in `supabase/README.md`; migrations are not applied by the app. Add the server-only values above as Supabase Edge Function Secrets. Then review `supabase/schedules/warranty-reminders.sql` and configure its three named values in Supabase Vault: project URL, publishable key, and the matching cron secret. The scheduled request uses a publishable key plus a separate cron secret; do not store a service-role key in Vault. Deploy the function and install the schedule only through the separately approved cloud setup process.

## Security

- Keep only one local environment file, `.env`, and verify it is Git-ignored. If any credential was ever committed or exposed, rotate it at its source; deleting a file does not revoke a credential.
- Public client keys are not secrets. RLS and server-side authorization are mandatory.
- Keep service-role, VAPID private, Expo access, and cron credentials in Edge Function Secrets. They must never be returned by an API response or written to logs.
- Supabase Edge Functions use injected platform variables and explicitly configured secrets. A local `.env` is not automatically copied to Supabase Cloud.
- Use least privilege, separate development and production credentials, and rotate credentials after suspected exposure.
