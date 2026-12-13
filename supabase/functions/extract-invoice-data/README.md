# Invoice and receipt extraction Edge Function

This function reads the signed-in user's saved OCR text from their own invoice or receipt row. It does not download or resend the document. It runs the **deterministic TypeScript parser** in `lib/invoice-parser/parser.ts`, which uses no external API, AI model or paid service. The result is validated (`validateInvoiceExtraction`) and evidence-checked (`enforceEvidence`) before a draft is stored. The user must review and explicitly confirm the draft. Only then does the server-side SQL transaction fill empty document metadata and create or deduplicate product rows and explicitly printed warranty rows.

It replaces the earlier Vertex AI / Gemini call. The request, response, states, review screen and confirmation RPC are unchanged.

## What the parser extracts

| Field | How it is found | Left empty when |
|---|---|---|
| Merchant | A `Sold by` / `Seller` / `Vendor` / `Store` … label. Otherwise the first heading-like line, flagged "Check" | Labelled values disagree |
| Invoice number | `Invoice No` / `Inv #` / `Bill No` / `Receipt No` followed by a token containing a digit | Two different numbers appear |
| Invoice and purchase date | `Purchase date` > `Invoice/Bill date` > `Order date` > `Date`. Otherwise the only date in the document, flagged | Due, warranty, expiry and delivery dates are ignored. Different dates under the same label strength. The day/month order cannot be decided |
| Total | `Grand total` / `Amount payable` / `Invoice total` > `Net amount` / `Total amount` > `Total`. Subtotal, tax, quantity, round-off and "in words" lines are excluded | Different totals under the same label strength |
| Subtotal, tax, discount | Their own labels | Conflicting values |
| Currency | `₹`, `INR`, `Rupees`, `Rs.<amount>`, `USD`, `€`, `£`, and other ISO codes. A GSTIN alone gives INR, flagged | Several currencies appear. A bare `$` |
| Products | `Product:` / `Item:` / `Description:` labels, plus table rows whose quantity × rate equals the amount | Unlabelled rows that fail the arithmetic check |
| Brand, model, serial, SKU | `Brand/Make`, `Model No`, `Serial No` / `S/N` / `IMEI`, `SKU` / `Item code` labels | Not printed |
| Warranty | Only when printed: "1 year warranty", "Warranty: 24 months", "Two-year warranty", "Warranty valid till 14/03/2028" | "No warranty", "Warranty: N/A", or a warranty mentioned with no duration or date. A footer warranty when there are several products |

**Formats:**
- Amounts: Indian grouping (`1,23,456.78`), international grouping (`1,234,567.89`), `Rs. 1,499/-`. Malformed grouping and more than two decimal places are rejected. Bare integers are never read as money, because they may be quantities, years, PIN codes or IDs.
- Dates: `DD/MM/YYYY`, `DD-MM-YY`, `DD.MM.YYYY`, `YYYY-MM-DD`, `15 Mar 2026`, `15th March, 2026`, `15-Mar-2026`, `March 15, 2026`.
- Day/month order: a numeric date such as `03/04/2026` is resolved only from a printed signal: a `DD/MM/YYYY` hint, INR/GBP/EUR and similar (day-first), USD (month-first), or a GSTIN. A date resolved that way is flagged "Check". With no signal it is left empty.

**Duplicates:** products with the same serial number, or the same name, brand and model (ignoring case and punctuation), are merged. This covers "original/duplicate copy" PDFs and repeated rows. Conflicting attributes keep the first value and are flagged.

**Confidence:** a fixed indicator of how a value was found, not a probability:

| Value | How it was found |
|---|---|
| 0.9 | Strong label |
| 0.8 | Weaker label |
| 0.75 | Arithmetic-validated table row |
| 0.6 | Inferred |
| 0.45 | Positional guess |

Values below 0.65 are shown as "Check" on the review screen. Each value carries the exact OCR line it came from as evidence.

**Warranty expiry:** derived only when printed. If only a duration is printed, the confirmation RPC calculates the expiry from the warranty start or purchase date at confirm time, so it stays consistent with the dates the user reviewed.

## Configuration

- No secrets and no external providers. Only the injected `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are used.
- `GOOGLE_*` and `VERTEX_AI_*` are no longer read by any function.
- It relies on migration `20261212000500_add_ai_invoice_extraction.sql`, which provides the draft columns and the service-role-only `confirm_document_ai_extraction` RPC. The column names keep the `ai_` prefix to avoid a production schema change.
- Deploy with JWT verification enabled (the default), and only with explicit approval. No deployment is performed by this change.

## Processing states and limits

The states are `not_requested`, `processing`, `review`, `failed`, `cancelled` and `confirmed`. A conditional row update stops competing requests from processing the same document twice. Failed and cancelled rows may be retried.

OCR text longer than 200,000 characters is rejected (413). Parsing is linear in text size and finishes in milliseconds.

Line-item tables that print tax columns between quantity and amount are not turned into products. The user adds those in review.

The confirmation RPC is not executable by `anon` or `authenticated`. User edits are revalidated on the server.
