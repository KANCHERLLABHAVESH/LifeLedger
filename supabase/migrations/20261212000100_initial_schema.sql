create extension if not exists "pgcrypto";

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  document_type text not null check (document_type in ('invoice', 'receipt', 'warranty', 'other')),
  storage_path text not null check (storage_path like user_id::text || '/%'),
  file_type text not null check (file_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')),
  seller_name text,
  invoice_number text,
  purchase_date date,
  total_amount numeric(12, 2) check (total_amount is null or total_amount >= 0),
  extraction_status text not null default 'pending' check (extraction_status in ('pending', 'processing', 'complete', 'failed', 'not_requested')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, storage_path)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid,
  product_name text not null check (length(trim(product_name)) > 0),
  brand text,
  model_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (document_id, user_id) references public.documents(id, user_id) on delete set null (document_id)
);

create table public.warranties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null,
  document_id uuid,
  warranty_duration_months integer check (warranty_duration_months is null or warranty_duration_months > 0),
  warranty_start_date date,
  expiry_date date,
  status text not null default 'active' check (status in ('active', 'expired', 'cancelled', 'unknown')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (product_id, user_id) references public.products(id, user_id) on delete cascade,
  foreign key (document_id, user_id) references public.documents(id, user_id) on delete set null (document_id),
  check (expiry_date is null or warranty_start_date is null or expiry_date >= warranty_start_date)
);

create table public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  reminder_days integer[] not null default array[30, 7, 1]::integer[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cardinality(reminder_days) between 1 and 10),
  check (array_position(reminder_days, null) is null),
  check (0 < all(reminder_days))
);

create table public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  warranty_id uuid not null,
  reminder_type text not null check (reminder_type in ('expiry_reminder', 'expired_notice', 'custom')),
  scheduled_at timestamptz not null,
  sent_at timestamptz,
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'failed', 'cancelled')),
  created_at timestamptz not null default now(),
  foreign key (warranty_id, user_id) references public.warranties(id, user_id) on delete cascade
);

create table public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_token text not null check (length(trim(device_token)) > 0),
  platform text not null check (platform in ('ios', 'android', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, device_token)
);

create index documents_user_created_idx on public.documents(user_id, created_at desc);
create index documents_purchase_date_idx on public.documents(user_id, purchase_date);
create index products_user_created_idx on public.products(user_id, created_at desc);
create index products_document_idx on public.products(document_id);
create index warranties_user_expiry_idx on public.warranties(user_id, expiry_date);
create index warranties_product_idx on public.warranties(product_id);
create index warranties_document_idx on public.warranties(document_id);
create index notification_logs_user_scheduled_idx on public.notification_logs(user_id, scheduled_at desc);
create index notification_logs_due_idx on public.notification_logs(status, scheduled_at) where status = 'scheduled';

create trigger profiles_set_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger documents_set_updated_at before update on public.documents for each row execute function public.set_updated_at();
create trigger products_set_updated_at before update on public.products for each row execute function public.set_updated_at();
create trigger warranties_set_updated_at before update on public.warranties for each row execute function public.set_updated_at();
create trigger notification_preferences_set_updated_at before update on public.notification_preferences for each row execute function public.set_updated_at();
create trigger device_tokens_set_updated_at before update on public.device_tokens for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.email,
    new.raw_user_meta_data ->> 'avatar_url'
  );
  insert into public.notification_preferences (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
revoke execute on function public.handle_new_user() from public, anon, authenticated;

alter table public.profiles enable row level security;
alter table public.documents enable row level security;
alter table public.products enable row level security;
alter table public.warranties enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_logs enable row level security;
alter table public.device_tokens enable row level security;

create policy "profiles_select_own" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "profiles_delete_own" on public.profiles for delete to authenticated using ((select auth.uid()) = id);

create policy "documents_select_own" on public.documents for select to authenticated using ((select auth.uid()) = user_id);
create policy "documents_insert_own" on public.documents for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "documents_update_own" on public.documents for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "documents_delete_own" on public.documents for delete to authenticated using ((select auth.uid()) = user_id);

create policy "products_select_own" on public.products for select to authenticated using ((select auth.uid()) = user_id);
create policy "products_insert_own" on public.products for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "products_update_own" on public.products for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "products_delete_own" on public.products for delete to authenticated using ((select auth.uid()) = user_id);

create policy "warranties_select_own" on public.warranties for select to authenticated using ((select auth.uid()) = user_id);
create policy "warranties_insert_own" on public.warranties for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "warranties_update_own" on public.warranties for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "warranties_delete_own" on public.warranties for delete to authenticated using ((select auth.uid()) = user_id);

create policy "notification_preferences_select_own" on public.notification_preferences for select to authenticated using ((select auth.uid()) = user_id);
create policy "notification_preferences_insert_own" on public.notification_preferences for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "notification_preferences_update_own" on public.notification_preferences for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "notification_preferences_delete_own" on public.notification_preferences for delete to authenticated using ((select auth.uid()) = user_id);

create policy "notification_logs_select_own" on public.notification_logs for select to authenticated using ((select auth.uid()) = user_id);
-- notification_logs are written only by backend jobs (service role bypasses RLS); clients may read their own.

create policy "device_tokens_select_own" on public.device_tokens for select to authenticated using ((select auth.uid()) = user_id);
create policy "device_tokens_insert_own" on public.device_tokens for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "device_tokens_update_own" on public.device_tokens for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "device_tokens_delete_own" on public.device_tokens for delete to authenticated using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lifeledger-documents', 'lifeledger-documents', false, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "lifeledger_documents_select_own" on storage.objects for select to authenticated
using (bucket_id = 'lifeledger-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "lifeledger_documents_insert_own" on storage.objects for insert to authenticated
with check (bucket_id = 'lifeledger-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "lifeledger_documents_update_own" on storage.objects for update to authenticated
using (bucket_id = 'lifeledger-documents' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'lifeledger-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "lifeledger_documents_delete_own" on storage.objects for delete to authenticated
using (bucket_id = 'lifeledger-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
