-- OCR result and processing metadata. The existing extraction_status constraint
-- already supports pending, processing, complete, failed, and not_requested.
alter table public.documents
  add column extracted_text text,
  add column extraction_error text,
  add column extraction_started_at timestamptz,
  add column extraction_completed_at timestamptz,
  add constraint documents_extracted_text_size check (extracted_text is null or length(extracted_text) <= 1000000),
  add constraint documents_extraction_error_size check (extraction_error is null or length(extraction_error) <= 1000);

-- Keep OCR output/status server-owned. Preserve the client metadata operations
-- used by the app while allowing only the backend service role to write OCR fields.
revoke insert, update on public.documents from authenticated;
grant insert (user_id, title, document_type, storage_path, file_type, seller_name,
              invoice_number, purchase_date, total_amount, notes)
  on public.documents to authenticated;
grant update (title, document_type, seller_name, invoice_number, purchase_date,
              total_amount, notes)
  on public.documents to authenticated;

