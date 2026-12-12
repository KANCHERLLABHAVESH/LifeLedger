# Document OCR Edge Function

`process-document-ocr` is called by authenticated clients through Supabase Functions. It downloads the owner's object from the private `lifeledger-documents` bucket, validates its stored MIME type, actual bytes, signature, and 20 MiB maximum, then calls Google Document AI Enterprise Document OCR. Provider credentials are read only from the Edge Function environment.

## One-time backend setup (manual)

1. In Google Cloud, enable billing and the Document AI API, create an **Enterprise Document OCR** processor, and create a dedicated service account with the least-privilege Document AI processing permissions.
2. In the Supabase Dashboard, open **Edge Functions → Secrets** and configure `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_DOCUMENT_AI_PROJECT_ID`, `GOOGLE_DOCUMENT_AI_LOCATION`, and `GOOGLE_DOCUMENT_AI_PROCESSOR_ID`. Store the private key only in Edge Function Secrets. Do not put these values in Expo `.env`, `EXPO_PUBLIC_*`, app config, or the mobile/web bundle.
3. Keep function JWT verification enabled. The function independently validates the caller's Supabase session and document ownership.
4. Review and manually apply `supabase/migrations/20261212000400_add_document_ocr_results.sql` before deploying this function. It adds OCR output columns and restricts authenticated column-level writes so OCR state/text can be written by the backend only.
5. Deploy the function only after reviewing its code and configuring the secrets. No deployment is performed by this change.

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. The service-role key is backend-only and must never be copied into client configuration. The code validates the user JWT before using the server client and applies an additional `user_id` predicate to all document reads/writes.

## Current processing boundary

The synchronous Document AI processor accepts at most 15 pages per request. The existing 20 MiB size limit is enforced independently. Larger PDFs need a future asynchronous batch workflow with Google Cloud Storage input/output and cleanup. OCR supports JPEG, PNG, WebP, and PDF; HEIC remains uploadable but is deliberately not offered for OCR. Google Document AI supports multilingual document OCR and returns ordered document text. Review current quotas, regional availability, data processing terms, and pricing in the Google Cloud project before enabling it.
