-- Additive AI extraction draft state. OCR columns and their ownership policy stay unchanged.
alter table public.documents
  add column ai_extraction_status text not null default 'not_requested'
    check (ai_extraction_status in ('not_requested', 'processing', 'review', 'failed', 'cancelled', 'confirmed')),
  add column ai_extraction_data jsonb,
  add column ai_extraction_error text,
  add column ai_extraction_started_at timestamptz,
  add column ai_extraction_completed_at timestamptz,
  add column ai_extraction_confirmed_at timestamptz,
  add constraint documents_ai_extraction_error_size check (ai_extraction_error is null or length(ai_extraction_error) <= 1000),
  add constraint documents_ai_extraction_data_size check (ai_extraction_data is null or pg_column_size(ai_extraction_data) <= 1048576);

-- Authenticated clients may read only rows permitted by documents_select_own.
-- The existing column-level UPDATE grant intentionally excludes all AI-owned fields.
revoke insert, update on public.documents from authenticated;
grant insert (user_id, title, document_type, storage_path, file_type, seller_name,
              invoice_number, purchase_date, total_amount, notes)
  on public.documents to authenticated;
grant update (title, document_type, seller_name, invoice_number, purchase_date,
              total_amount, notes)
  on public.documents to authenticated;

-- Applies only user-confirmed, server-validated data in one transaction. This RPC is
-- callable by the Edge Function's service role only; it is never exposed to clients.
create or replace function public.confirm_document_ai_extraction(
  p_user_id uuid,
  p_document_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_product jsonb;
  v_warranty jsonb;
  v_product_id uuid;
  v_name text;
  v_brand text;
  v_model text;
  v_provider text;
  v_duration numeric;
  v_unit text;
  v_start date;
  v_expiry date;
  v_months integer;
  v_created_products integer := 0;
  v_created_warranties integer := 0;
  v_purchase_date date;
  v_total numeric;
  v_seller text;
  v_invoice_number text;
  v_unit_price numeric;
begin
  if p_user_id is null or p_document_id is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid confirmation request';
  end if;

  -- Serialize AI confirmations for one account so cross-document serial-number
  -- deduplication cannot race another AI confirmation for that same user.
  perform 1 from auth.users where id = p_user_id for update;

  select * into v_doc from public.documents
    where id = p_document_id and user_id = p_user_id for update;
  if not found then raise exception 'Document not found'; end if;
  if v_doc.extraction_status <> 'complete' then raise exception 'OCR must be complete'; end if;
  if v_doc.ai_extraction_status = 'confirmed' then
    return jsonb_build_object('status', 'confirmed', 'created_products', 0, 'created_warranties', 0);
  end if;
  if v_doc.ai_extraction_status <> 'review' then raise exception 'Extraction is not awaiting review'; end if;

  v_seller := nullif(btrim(p_payload #>> '{merchant_name,value}'), '');
  v_invoice_number := nullif(btrim(p_payload #>> '{invoice_number,value}'), '');
  if coalesce(v_doc.seller_name, '') = '' and v_seller is not null then
    update public.documents set seller_name = v_seller where id = p_document_id and user_id = p_user_id;
  end if;
  if coalesce(v_doc.invoice_number, '') = '' and v_invoice_number is not null then
    update public.documents set invoice_number = v_invoice_number where id = p_document_id and user_id = p_user_id;
  end if;
  if v_doc.purchase_date is null and nullif(p_payload #>> '{purchase_date,value}', '') is not null then
    v_purchase_date := (p_payload #>> '{purchase_date,value}')::date;
    update public.documents set purchase_date = v_purchase_date where id = p_document_id and user_id = p_user_id;
  end if;
  if v_doc.total_amount is null and nullif(p_payload #>> '{total_amount,value}', '') is not null then
    v_total := (p_payload #>> '{total_amount,value}')::numeric;
    if v_total < 0 then raise exception 'Invalid total'; end if;
    update public.documents set total_amount = v_total where id = p_document_id and user_id = p_user_id;
  end if;

  for v_product in select value from jsonb_array_elements(coalesce(p_payload->'products', '[]'::jsonb)) loop
    v_name := nullif(btrim(v_product #>> '{product_name,value}'), '');
    if v_name is null then continue; end if;
    v_brand := nullif(btrim(v_product #>> '{brand,value}'), '');
    v_model := nullif(btrim(v_product #>> '{model_number,value}'), '');
    -- A product record is one item, so store the unit price. The line total is used only when the
    -- line is a single item (quantity missing or 1); for "2 x 1500" the price is 1500, not 3000.
    v_unit_price := coalesce(nullif(v_product #>> '{unit_price,value}', '')::numeric,
      case when coalesce(nullif(v_product #>> '{quantity,value}', '')::numeric, 1) = 1
        then nullif(v_product #>> '{product_total,value}', '')::numeric end);

    select id into v_product_id from public.products
      where user_id = p_user_id
        and (
          (nullif(btrim(v_product #>> '{serial_number,value}'), '') is not null
            and serial_number = nullif(btrim(v_product #>> '{serial_number,value}'), ''))
          or (document_id = p_document_id
            and lower(btrim(product_name)) = lower(v_name)
            and lower(coalesce(brand, '')) = lower(coalesce(v_brand, ''))
            and lower(coalesce(model_number, '')) = lower(coalesce(v_model, '')))
        )
      order by created_at asc limit 1;
    if v_product_id is null then
      insert into public.products(user_id, document_id, product_name, brand, model_number,
        serial_number, purchase_date, purchase_price, merchant_name)
      values (p_user_id, p_document_id, v_name, v_brand, v_model,
        nullif(btrim(v_product #>> '{serial_number,value}'), ''),
        coalesce(nullif(p_payload #>> '{purchase_date,value}', '')::date, v_doc.purchase_date),
        v_unit_price,
        coalesce(v_seller, v_doc.seller_name)) returning id into v_product_id;
      v_created_products := v_created_products + 1;
    else
      update public.products set
        document_id = coalesce(document_id, p_document_id),
        brand = coalesce(brand, v_brand),
        model_number = coalesce(model_number, v_model),
        serial_number = coalesce(serial_number, nullif(btrim(v_product #>> '{serial_number,value}'), '')),
        purchase_date = coalesce(purchase_date, nullif(p_payload #>> '{purchase_date,value}', '')::date, v_doc.purchase_date),
        purchase_price = coalesce(purchase_price, v_unit_price),
        merchant_name = coalesce(merchant_name, v_seller, v_doc.seller_name)
      where id = v_product_id and user_id = p_user_id;
    end if;

    if v_product #>> '{warranty_explicit,value}' = 'true' then
      v_provider := nullif(btrim(v_product #>> '{warranty_provider,value}'), '');
      v_duration := nullif(v_product #>> '{warranty_duration,value}', '')::numeric;
      v_unit := v_product #>> '{warranty_duration_unit,value}';
      v_start := coalesce(nullif(v_product #>> '{warranty_start_date,value}', '')::date,
        nullif(p_payload #>> '{purchase_date,value}', '')::date, v_doc.purchase_date);
      v_expiry := nullif(v_product #>> '{warranty_expiry_date,value}', '')::date;
      if v_duration is not null then
        if v_duration <= 0 or v_duration <> trunc(v_duration) or v_unit not in ('months', 'years') then
          raise exception 'Invalid confirmed warranty duration';
        end if;
        v_months := (v_duration * case when v_unit = 'years' then 12 else 1 end)::integer;
      else
        v_months := null;
      end if;
      if v_expiry is null and v_start is not null and v_months is not null then
        v_expiry := (v_start + make_interval(months => v_months))::date;
      end if;
      if v_start is not null and v_expiry is not null and v_expiry < v_start then
        raise exception 'Warranty expiry precedes warranty start';
      end if;
      if v_start is not null or v_expiry is not null or v_months is not null then
        if not exists (select 1 from public.warranties where user_id = p_user_id and product_id = v_product_id
          and document_id = p_document_id and provider_name is not distinct from v_provider
          and expiry_date is not distinct from v_expiry) then
          insert into public.warranties(user_id, product_id, document_id, warranty_duration_months,
            warranty_start_date, expiry_date, status, provider_name, duration_unit, terms)
          values (p_user_id, v_product_id, p_document_id, v_months, v_start, v_expiry,
            case when v_expiry is not null and v_expiry < current_date then 'expired' else 'active' end,
            v_provider, case when v_unit in ('months', 'years') then v_unit else 'months' end,
            nullif(btrim(v_product #>> '{warranty_terms,value}'), ''));
          v_created_warranties := v_created_warranties + 1;
        end if;
      end if;
    end if;
    v_product_id := null;
  end loop;

  update public.documents set ai_extraction_data = p_payload,
    ai_extraction_status = 'confirmed', ai_extraction_error = null,
    ai_extraction_confirmed_at = now()
    where id = p_document_id and user_id = p_user_id;
  return jsonb_build_object('status', 'confirmed', 'created_products', v_created_products, 'created_warranties', v_created_warranties);
end;
$$;

revoke all on function public.confirm_document_ai_extraction(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_document_ai_extraction(uuid, uuid, jsonb) to service_role;
