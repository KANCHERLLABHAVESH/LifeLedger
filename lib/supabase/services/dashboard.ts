import { supabase, supabaseConfigError } from '../client';
import type { ServiceResult } from '../errors';
import type { DashboardDocument, DashboardProduct, DashboardWarranty } from '@/lib/dashboard/model';

export type DashboardData = { documents: DashboardDocument[]; products: DashboardProduct[]; warranties: DashboardWarranty[] };
const PAGE_SIZE = 500;
const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });

async function fetchPages<T>(loadPage: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>): Promise<ServiceResult<T[]>> {
  const output: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const result = await loadPage(from, from + PAGE_SIZE - 1);
    if (result.error) return fail(result.error.message);
    const page = result.data ?? [];
    output.push(...page);
    if (page.length < PAGE_SIZE) return { data: output, error: null };
  }
}

/** Narrow, paginated dashboard query. RLS applies and every query also filters by the authenticated user. */
export async function loadDashboardData(): Promise<ServiceResult<DashboardData>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return fail(authError?.message ?? 'Sign in to view your dashboard.');
  const userId = auth.user.id;
  const [documentResult, productResult, warrantyResult] = await Promise.all([
    fetchPages<DashboardDocument>(async (from, to) => {
      const { data, error } = await supabase.from('documents')
        .select('id,user_id,title,document_type,seller_name,purchase_date,total_amount,created_at,extraction_status,ai_extraction_status,confirmed_currency:ai_extraction_data->currency->>value')
        .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(from, to);
      return { data: data as unknown as DashboardDocument[] | null, error };
    }),
    fetchPages<DashboardProduct>(async (from, to) => {
      const { data, error } = await supabase.from('products')
        .select('id,user_id,document_id,product_name,category,purchase_date,purchase_price,created_at')
        .eq('user_id', userId).order('created_at', { ascending: false }).order('id').range(from, to);
      return { data: data as unknown as DashboardProduct[] | null, error };
    }),
    fetchPages<DashboardWarranty>(async (from, to) => {
      const { data, error } = await supabase.from('warranties')
        .select('id,user_id,product_id,expiry_date,status,provider_name')
        .eq('user_id', userId).order('id').range(from, to);
      return { data: data as unknown as DashboardWarranty[] | null, error };
    }),
  ]);
  const error = documentResult.error ?? productResult.error ?? warrantyResult.error;
  if (error) return fail(error);
  return { data: { documents: documentResult.data ?? [], products: productResult.data ?? [], warranties: warrantyResult.data ?? [] }, error: null };
}

export const DASHBOARD_PAGE_SIZE = PAGE_SIZE;
