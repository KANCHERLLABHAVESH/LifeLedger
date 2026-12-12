# Invoice and receipt extraction Edge Function

This function reads the signed-in user's saved OCR text from their owned invoice/receipt row. It does not download or resend the document. The model response is schema constrained and independently validated before a draft is stored. A user must review and explicitly confirm the draft before the server-side SQL transaction fills empty document metadata and creates/deduplicates product and explicitly confirmed warranty rows.

## Provider choice

The implementation uses Google Gemini 3.8 Flash through Vertex AI. It fits the existing Google Cloud service-account OAuth pattern, accepts structured JSON output, supports a broad set of languages, and is a newer model with a later published lifecycle than 3.7 Flash. Google's published token rates vary by serving mode and have scheduled changes; check current pricing, region availability, model lifecycle, language quality for your documents, and data-processing terms before enabling it. Structured output constrains formatting, not factual accuracy; all returned values remain reviewable and no model assertion is saved as fact automatically.

## Manual setup (not performed here)

1. Enable the Vertex AI API in the Google Cloud project used for OCR. Confirm the chosen Gemini model is available in the configured location.
2. Grant the existing dedicated Google service account the least privilege needed to call Vertex AI (Google's `Vertex AI User` role is the standard starting point). Confirm any organization policies and billing settings.
3. In Supabase Edge Function Secrets, the function reuses `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, and `GOOGLE_DOCUMENT_AI_PROJECT_ID` from the OCR server setup. Add `VERTEX_AI_LOCATION` (for example `global`) and `VERTEX_AI_MODEL_ID` (default `gemini-3.8-flash`) as server-side configuration. Keep all these out of Expo env and client bundles. Supabase provides its URL, anon key, and service-role key to Edge Functions; the service-role key is used only server-side.
4. Review and manually apply `supabase/migrations/20261212000500_add_ai_invoice_extraction.sql`. It adds columns and a service-role-only confirmation function. Do not apply until the SQL has been reviewed against the target database.
5. Deploy `extract-invoice-data` with JWT verification enabled after migration/config review. No deployment is performed by this code change.

## Processing states and limits

States are `not_requested`, `processing`, `review`, `failed`, `cancelled`, and `confirmed`. A conditional row update prevents competing requests from starting multiple provider calls. Failed/cancelled rows may be retried. Saved OCR text is capped at one million characters by the OCR module; provider requests time out after 45 seconds. Large OCR output can incur provider cost and should be monitored. The Edge Function validates document ownership, completed OCR, payload shape, dates, currency, numbers, and explicit warranty evidence before saving.

The database confirmation RPC is not executable by `anon` or `authenticated`; the Edge Function calls it using the server service role after validating the signed-in user and ownership. User edits are revalidated. Existing document values and existing product attributes are preserved where already populated. Warranty records are created only when the reviewed payload explicitly says coverage is present and contains usable warranty timing data.
