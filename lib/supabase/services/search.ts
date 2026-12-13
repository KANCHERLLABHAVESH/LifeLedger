import { supabase, supabaseConfigError } from '../client';
import type { DocumentRecord } from './documents';
import type { ProductRecord } from './products';
import type { WarrantyRecord } from './warranties';
import type { ServiceResult } from '../errors';
import { normalizeSearchTerm, validateSearchInput, type SearchCategory, type SearchFilters, type SearchSort } from '@/lib/search/model';
import { getWarrantyStatus } from '@/lib/warranties/logic';
import { calendarToday, todayDateOnly } from '@/lib/settings/model';

export type SearchWarranty = Pick<WarrantyRecord, 'id' | 'product_id' | 'expiry_date' | 'provider_name' | 'warranty_type' | 'status' | 'created_at'> & {
  products: Pick<ProductRecord, 'product_name' | 'brand' | 'model_number' | 'serial_number'> | null;
};
export type SearchDocument = Pick<DocumentRecord, 'id' | 'title' | 'document_type' | 'seller_name' | 'invoice_number' | 'purchase_date' | 'total_amount' | 'created_at'>;
export type SearchProduct = Pick<ProductRecord, 'id' | 'product_name' | 'brand' | 'model_number' | 'serial_number' | 'category' | 'purchase_date' | 'created_at'>;
export type SearchPage<T> = { items: T[]; count: number; page: number; pageSize: number };
export type LifeLedgerSearchResult = {
  documents: SearchPage<SearchDocument>;
  products: SearchPage<SearchProduct>;
  warranties: SearchPage<SearchWarranty>;
};
export type LifeLedgerSearchInput = {
  query?: string;
  filters?: Partial<SearchFilters>;
  category?: SearchCategory;
  sort?: SearchSort;
  page?: number;
  pageSize?: number;
};
const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });
const emptyPage = <T>(page: number, pageSize: number): SearchPage<T> => ({ items: [], count: 0, page, pageSize });
const skippedPage = <T>(page: number, pageSize: number): ServiceResult<SearchPage<T>> => ({ data: emptyPage<T>(page, pageSize), error: null });
const datePattern = (value: string) => `${value}T00:00:00.000Z`;
const ilikePattern = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

function applyTextSearch<T extends { or: (filters: string) => T }>(builder: T, fields: string[], query: string): T {
  const term = normalizeSearchTerm(query);
  if (!term) return builder;
  const value = `%${term}%`;
  return builder.or(fields.map((field) => `${field}.ilike.${value}`).join(','));
}

function sortColumn(category: Exclude<SearchCategory, 'all'>, sort: SearchSort): { column: string; ascending: boolean; nullsFirst?: boolean } {
  if (sort === 'alphabetical') return { column: category === 'documents' ? 'title' : category === 'products' ? 'product_name' : 'provider_name', ascending: true };
  if (sort === 'oldest') return { column: 'created_at', ascending: true };
  if (sort === 'expiry' && category === 'warranties') return { column: 'expiry_date', ascending: true, nullsFirst: false };
  if (sort === 'purchase' && category === 'documents') return { column: 'purchase_date', ascending: false, nullsFirst: false };
  if (sort === 'purchase' && category === 'products') return { column: 'purchase_date', ascending: false, nullsFirst: false };
  if (sort === 'amount' && category === 'documents') return { column: 'total_amount', ascending: false, nullsFirst: false };
  return { column: 'created_at', ascending: false };
}

/** `timeZone` is the user's zone, so warranty status filters agree with the dates shown on screen. */
export async function searchLifeLedger(input: LifeLedgerSearchInput = {}, options: { timeZone?: string | null } = {}): Promise<ServiceResult<LifeLedgerSearchResult>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const validation = validateSearchInput(input);
  if (validation.error) return fail(validation.error);
  const category = input.category ?? 'all';
  if (!['all', 'documents', 'products', 'warranties'].includes(category)) return fail('Choose a valid search category.');
  const sort = input.sort ?? 'newest';
  if (!['newest', 'oldest', 'alphabetical', 'expiry', 'purchase', 'amount'].includes(sort)) return fail('Choose a valid sort order.');
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return fail(authError?.message ?? 'Sign in to search your LifeLedger.');
  const { filters, query, page, pageSize } = validation;
  const from = page * pageSize;
  const to = from + pageSize - 1;
  const selected = (table: Exclude<SearchCategory, 'all'>) => category === 'all' || category === table;

  const [documents, products, warranties] = await Promise.all([
    selected('documents') ? searchDocuments(auth.user.id, filters, query, sort, page, pageSize, from, to) : Promise.resolve(skippedPage<SearchDocument>(page, pageSize)),
    selected('products') ? searchProducts(auth.user.id, filters, query, sort, page, pageSize, from, to) : Promise.resolve(skippedPage<SearchProduct>(page, pageSize)),
    selected('warranties') ? searchWarranties(auth.user.id, filters, query, sort, page, pageSize, from, to, options.timeZone ?? null) : Promise.resolve(skippedPage<SearchWarranty>(page, pageSize)),
  ]);
  const error = documents.error ?? products.error ?? warranties.error;
  if (error) return fail(error);
  return { data: { documents: documents.data!, products: products.data!, warranties: warranties.data! }, error: null };
}

async function searchDocuments(userId: string, f: SearchFilters, query: string, sort: SearchSort, page: number, pageSize: number, from: number, to: number): Promise<ServiceResult<SearchPage<SearchDocument>>> {
  const order = sortColumn('documents', sort);
  let request = supabase.from('documents').select('id,title,document_type,seller_name,invoice_number,purchase_date,total_amount,created_at', { count: 'exact' }).eq('user_id', userId);
  request = applyTextSearch(request, ['title', 'seller_name', 'invoice_number', 'document_type', 'notes'], query);
  if (f.documentType !== 'all') request = request.eq('document_type', f.documentType as DocumentRecord['document_type']);
  if (f.seller.trim()) request = request.ilike('seller_name', ilikePattern(f.seller.trim()));
  if (f.purchaseFrom) request = request.gte('purchase_date', f.purchaseFrom);
  if (f.purchaseTo) request = request.lte('purchase_date', f.purchaseTo);
  if (f.amountMin) request = request.gte('total_amount', Number(f.amountMin));
  if (f.amountMax) request = request.lte('total_amount', Number(f.amountMax));
  if (f.documentCreatedFrom) request = request.gte('created_at', datePattern(f.documentCreatedFrom));
  if (f.documentCreatedTo) request = request.lt('created_at', datePattern(addDays(f.documentCreatedTo, 1)));
  const { data, count, error } = await request.order(order.column as never, { ascending: order.ascending, nullsFirst: order.nullsFirst }).range(from, to);
  return error ? fail(error.message) : { data: { items: data ?? [], count: count ?? 0, page, pageSize }, error: null };
}

async function searchProducts(userId: string, f: SearchFilters, query: string, sort: SearchSort, page: number, pageSize: number, from: number, to: number): Promise<ServiceResult<SearchPage<SearchProduct>>> {
  const order = sortColumn('products', sort);
  const selection = `id,product_name,brand,model_number,serial_number,category,purchase_date,created_at${f.uncoveredOnly ? ',warranties!warranties_product_id_user_id_fkey(id)' : ''}`;
  let request = supabase.from('products').select(selection, { count: 'exact' }).eq('user_id', userId);
  request = applyTextSearch(request, ['product_name', 'brand', 'model_number', 'serial_number'], query);
  if (f.brand.trim()) request = request.ilike('brand', ilikePattern(f.brand.trim()));
  if (f.productCategory.trim()) request = request.ilike('category', ilikePattern(f.productCategory.trim()));
  if (f.productCreatedFrom) request = request.gte('created_at', datePattern(f.productCreatedFrom));
  if (f.productCreatedTo) request = request.lt('created_at', datePattern(addDays(f.productCreatedTo, 1)));
  if (f.uncoveredOnly) request = request.is('warranties', null);
  const { data, count, error } = await request.order(order.column as never, { ascending: order.ascending, nullsFirst: order.nullsFirst }).range(from, to);
  return error ? fail(error.message) : { data: { items: (data ?? []) as unknown as SearchProduct[], count: count ?? 0, page, pageSize }, error: null };
}

async function searchWarranties(userId: string, f: SearchFilters, query: string, sort: SearchSort, page: number, pageSize: number, from: number, to: number, timeZone: string | null): Promise<ServiceResult<SearchPage<SearchWarranty>>> {
  const order = sortColumn('warranties', sort);
  let request = supabase.from('warranties').select('id,product_id,expiry_date,provider_name,warranty_type,status,created_at,matched_product:products!warranties_product_id_user_id_fkey(),products:products!warranties_product_id_user_id_fkey!inner(product_name,brand,model_number,serial_number)', { count: 'exact' }).eq('user_id', userId);
  const term = normalizeSearchTerm(query);
  if (term) {
    const pattern = `%${term}%`;
    const warrantyFields = ['provider_name', 'warranty_type', 'status'].map((field) => `${field}.ilike.${pattern}`);
    // PostgREST cannot OR regular root and embedded fields directly. Filter an empty alias,
    // then OR its non-null marker with root matches; embed the product details separately.
    request = request.or([...warrantyFields, 'matched_product.not.is.null'].join(','));
    request = request.or(['product_name', 'brand', 'model_number', 'serial_number'].map((field) => `${field}.ilike.${pattern}`).join(','), { referencedTable: 'matched_product' });
  }
  request = request.neq('status', 'cancelled');
  if (f.linkedProduct) request = request.ilike('products.product_name', ilikePattern(f.linkedProduct));
  if (f.expiryFrom) request = request.gte('expiry_date', f.expiryFrom);
  if (f.expiryTo) request = request.lte('expiry_date', f.expiryTo);
  const today = todayDateOnly(timeZone);
  if (f.warrantyStatus === 'active') request = request.gt('expiry_date', addDays(today, 30));
  if (f.warrantyStatus === 'expiring_soon') request = request.gte('expiry_date', today).lte('expiry_date', addDays(today, 30));
  if (f.warrantyStatus === 'expired') request = request.lt('expiry_date', today);
  const { data, count, error } = await request.order(order.column as never, { ascending: order.ascending, nullsFirst: order.nullsFirst }).range(from, to);
  if (error) return fail(error.message);
  const items = ((data ?? []) as unknown as SearchWarranty[]).filter((item) =>
    f.warrantyStatus === 'all' || getWarrantyStatus(item.expiry_date, calendarToday(timeZone)) === f.warrantyStatus,
  ).map((item) => ({ ...item, products: item.products ?? null }));
  return { data: { items, count: count ?? 0, page, pageSize }, error: null };
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
