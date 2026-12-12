# Environment setup

LifeLedger has one local environment file, the repository root `.env`. `.env.example` is a tracked template, not a second local config file. Never replace or commit `.env`; copy safe placeholders from the example only when setting up a new checkout.

Expo reads the root `.env` at build time. Only explicitly referenced `EXPO_PUBLIC_*` variables are bundled. Edge Functions use Supabase's Deno runtime and read secrets through `Deno.env` in `supabase/functions/_shared/server-environment.ts`.

## Public application variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | Yes | Supabase project HTTPS URL (localhost is allowed for local development). |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key. RLS protects data; this key is public by design. |
| `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` | Web Push only | VAPID public key used by browsers. Never use the private key here. |
| `EXPO_PUBLIC_WEB_URL` | Optional | Web origin used for static/server-side auth callback construction. |

These values are visible in Android, iOS and Web bundles. Do not put Supabase secret/service-role keys, database passwords, Google credentials or VAPID private keys in any `EXPO_PUBLIC_*` variable.

## Supabase Edge Function configuration

Supabase injects `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions. Do not duplicate these in app configuration. The service-role key must only be used server-side.

Set the following in **Supabase Dashboard → Edge Functions → Secrets**:

| Secret | Function | Notes |
| --- | --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `process-document-ocr`, `extract-invoice-data` | Dedicated Google service account identity. |
| `GOOGLE_PRIVATE_KEY` | Same | PKCS#8 PEM private key. Literal `\\n` is supported. |
| `GOOGLE_DOCUMENT_AI_PROJECT_ID` | Same | Google Cloud project ID; Vertex AI reuses this project. |
| `GOOGLE_DOCUMENT_AI_LOCATION` | OCR | Processor region such as `us` or `eu`. |
| `GOOGLE_DOCUMENT_AI_PROCESSOR_ID` | OCR | Document AI processor identifier. |
| `VERTEX_AI_LOCATION` | AI extraction, optional | Defaults to `global`. |
| `VERTEX_AI_MODEL_ID` | AI extraction, optional | Defaults to `gemini-3.8-flash`; confirm the model is available in your project/region. |
| `WARRANTY_REMINDER_CRON_SECRET` | Reminders | High-entropy secret sent in `x-cron-secret` by Supabase Cron. |
| `WEB_PUSH_VAPID_KEYS_JSON` | Web Push | Private/public JWK pair; private key remains server-side. |
| `WEB_PUSH_VAPID_SUBJECT` | Web Push | Contact URI such as `mailto:alerts@example.com`. |
| `EXPO_ACCESS_TOKEN` | Native push, optional | Only required if Expo Enhanced Push Security is enabled. |

For local function serving, keep Edge Function values in the same root `.env` with public values; the function code reads only the names it needs. Do not create `.env.local` or per-function environment files. Supabase's injected local platform variables take precedence. Configure deployed secrets in the Supabase dashboard; do not upload the root `.env` wholesale.

Google Cloud setup requires enabling Document AI and Vertex AI APIs, creating a least-privilege service account, granting access to the chosen processor/model, and placing its credentials only in Supabase Edge Function Secrets. Never place its key in Expo, Vercel, source or app configuration.

## Supabase Vault and scheduled reminders

After reviewing `supabase/schedules/warranty-reminders.sql`, add these values in Supabase Vault: `lifeledger_supabase_url`, `lifeledger_publishable_key`, and `lifeledger_warranty_cron_secret`. The latter must match `WARRANTY_REMINDER_CRON_SECRET`. The scheduler uses a publishable key plus a separate cron secret; never store a service-role key in Vault for this job. The SQL is a manual artifact and must be reviewed and applied by an operator.

## Expo / EAS environments

Configure the four public app variables as EAS environment variables separately for `development`, `preview`, and `production` as applicable. Public values are embedded in builds even if EAS marks them sensitive. Set the non-secret `EAS_PROJECT_ID` when building so the typed `app.config.ts` adds `extra.eas.projectId`. Configure FCM v1 and APNs credentials through EAS for native push. Do not put Edge Function secrets in EAS.

Example (repeat for each EAS environment):

```sh
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value <project-url> --visibility plaintext
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value <publishable-key> --visibility plaintext
```

Set Web Push public key and web URL only where needed. `.env` is for local work and is not automatically available to cloud builds.

## Vercel

For Preview and Production builds, configure only `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the optional `EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` / `EXPO_PUBLIC_WEB_URL`. Build with `npx expo export --platform web`, output directory `dist`. Serve `/lifeledger-push-sw.js` from the origin root, deploy over HTTPS, and allow the deployed `/auth/callback` URL in Supabase Auth. Do not configure private Google, Supabase service-role, cron or VAPID secrets in Vercel; the project exports a static client.

## Adding a variable safely

Classify the value first. Public app values must use the `EXPO_PUBLIC_` prefix and be read only in `lib/config/public-environment.ts`; validate them and document them here and in `.env.example`. Private values belong in the shared Deno server configuration under `supabase/functions/_shared/` and in Supabase Edge Function Secrets, never in client code. Ordinary stable business constants should remain in source. Never print environment values in logs or checks.

The root `.gitignore` ignores `.env` and `.env.*` while allowing only the safe root `.env.example`. Check with `git check-ignore -v .env`. A leak requires rotation at its source; deleting it from the current tree or Git history does not make it safe.
