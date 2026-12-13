# Submit document OCR Edge Function

`submit-document-ocr` stores OCR text that was recognised **on the user's own device**. It replaces the retired `process-document-ocr` function, which sent files to Google Document AI.

## Where OCR runs

| Platform | Engine | File types |
|---|---|---|
| Android, iOS | Google ML Kit on-device text recognition (`@react-native-ml-kit/text-recognition`) | JPEG, PNG, WebP |
| Web | Tesseract.js (WebAssembly) for images; PDF.js text layer for PDFs, with scanned pages rendered and recognised by Tesseract.js | JPEG, PNG, WebP, PDF |

Nothing is sent to an OCR service, and there are no API keys, quotas or charges. The app fetches the private file through a short-lived signed URL (300 seconds), recognises it locally, and submits only the text. On Android/iOS, the temporary copy in the app cache is deleted right after recognition. The web engine files are self-hosted under `/ocr` (see `npm run ocr:web-assets`), so no CDN is contacted.

## What the function checks

1. The caller's Supabase session, verified with `auth.getUser`.
2. The request body: a valid document UUID, and text that is readable after normalisation (control characters removed) and at most 1,000,000 characters. The raw body is capped at 6 MB.
3. Document ownership (`user_id` predicate), the storage path prefix, and an OCR-eligible file type.
4. Status: completed text is never overwritten. `pending`, `failed` and `not_requested` are accepted. A `processing` row left by the retired flow is taken over only after 5 minutes.
5. The write is conditional on that status, so two devices submitting at once cannot overwrite each other.

The OCR columns stay server-owned: the `authenticated` role has no UPDATE grant on `extracted_text`, `extraction_status` or the timing columns (migration `20261212000400`). That is why the text is written here with the service role rather than by the client.

Shared, dependency-free rules live in `lib/ocr/submission.ts` and `lib/ocr/validation.ts` and are unit tested.

## Configuration

- No secrets. Only the values Supabase injects into every function: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- Keep JWT verification enabled (the default; there is no `verify_jwt` override in `supabase/config.jsonc`).
- No migration is needed beyond `20261212000400_add_document_ocr_results.sql`.

## Deployment (manual, not performed by this change)

```powershell
supabase functions deploy submit-document-ocr --remote=yzgumypotgpvgfmhonsd --use-api
```

Deploy it only after the migrations have been applied and with explicit approval. If `process-document-ocr` was ever deployed to a project, delete it there (`supabase functions delete process-document-ocr --remote=<ref>`, also with approval). The current production project has no functions deployed.

## Limits

- Android/iOS cannot OCR PDFs (ML Kit reads images). The app says so and points to the web app; it does not offer a button that would fail.
- The web reads at most 20 PDF pages.
- English (Latin script) only: ML Kit's Latin recogniser and Tesseract's `eng` data. Other scripts need additional models.
- Accuracy depends on image quality. Users can still enter all values by hand.
- The native ML Kit module needs a development or production build, not Expo Go.
