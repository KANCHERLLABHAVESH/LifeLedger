-- Additive product and warranty fields for Module 3. Existing rows remain valid.
alter table public.products
  add column serial_number text,
  add column category text,
  add column purchase_date date,
  add column purchase_price numeric(12, 2),
  add column merchant_name text,
  add column description text,
  add column product_image_path text;

alter table public.products
  add constraint products_purchase_price_nonnegative check (purchase_price is null or purchase_price >= 0),
  add constraint products_image_path_owner check (product_image_path is null or product_image_path like user_id::text || '/%');

alter table public.warranties
  add column provider_name text,
  add column warranty_type text,
  add column duration_unit text not null default 'months',
  add column terms text,
  add column notes text;

alter table public.warranties
  add constraint warranties_type_valid check (warranty_type is null or warranty_type in ('manufacturer', 'extended', 'additional')),
  add constraint warranties_duration_unit_valid check (duration_unit in ('months', 'years'));

create index products_user_category_idx on public.products(user_id, category);
create index products_user_purchase_date_idx on public.products(user_id, purchase_date desc);

