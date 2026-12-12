import { supabase, supabaseConfigError } from '../client';
import type { Database, Tables } from '../database.types';
import { type ServiceResult } from '../errors';
import { calculateExpiryDate, isValidDateOnly } from '@/lib/warranties/logic';

export type WarrantyRecord = Tables<'warranties'>;
export type WarrantyInput = Omit<Database['public']['Tables']['warranties']['Insert'], 'user_id' | 'id'>;
export type WarrantyUpdate = Omit<Database['public']['Tables']['warranties']['Update'], 'id' | 'user_id' | 'created_at' | 'updated_at'>;
const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });

async function userId(): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? { id: null, error: error?.message ?? 'Sign in to manage warranties.' } : { id: data.user.id, error: null };
}

async function validateLinks(productId: string, documentId: string | null | undefined, uid: string): Promise<string | null> {
  const { data: product, error: productError } = await supabase.from('products').select('id').eq('id', productId).eq('user_id', uid).maybeSingle();
  if (productError || !product) return productError?.message ?? 'Choose a product that belongs to your account.';
  if (documentId) {
    const { data: document, error } = await supabase.from('documents').select('id').eq('id', documentId).eq('user_id', uid).maybeSingle();
    if (error || !document) return error?.message ?? 'Choose a document that belongs to your account.';
  }
  return null;
}

function normalizeDuration(input: WarrantyInput | WarrantyUpdate): { error: string | null; data: Record<string, unknown> } {
  const data = { ...input } as Record<string, unknown>;
  const start = data.warranty_start_date;
  if (typeof start === 'string' && !isValidDateOnly(start)) return { error: 'Enter a valid warranty start date.' , data };
  if (typeof data.expiry_date === 'string' && !isValidDateOnly(data.expiry_date)) return { error: 'Enter a valid warranty expiry date.', data };
  const duration = data.warranty_duration_months;
  if (typeof duration === 'number') {
    if (!Number.isInteger(duration) || duration < 1) return { error: 'Warranty duration must be a positive whole number.', data };
    const unit = data.duration_unit === 'years' ? 'years' : 'months';
    const displayDuration = unit === 'years' ? duration / 12 : duration;
    if (!Number.isInteger(displayDuration)) return { error: 'The duration in years must be a whole number.', data };
    if (typeof start === 'string' && start) data.expiry_date = calculateExpiryDate(start, displayDuration, unit);
  }
  if (typeof start === 'string' && start && typeof data.expiry_date === 'string' && data.expiry_date < start) return { error: 'Expiry date cannot be before the start date.', data };
  if (typeof data.expiry_date === 'string') {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    data.status = data.expiry_date < today ? 'expired' : 'active';
  }
  return { error: null, data };
}

export async function listWarranties(): Promise<ServiceResult<WarrantyRecord[]>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await userId(); if (!auth.id) return fail(auth.error!);
  const { data, error } = await supabase.from('warranties').select('*').eq('user_id', auth.id).order('expiry_date', { ascending: true, nullsFirst: false });
  return error ? fail(error.message) : { data: data ?? [], error: null };
}

export async function getWarranty(id: string): Promise<ServiceResult<WarrantyRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await userId(); if (!auth.id) return fail(auth.error!);
  const { data, error } = await supabase.from('warranties').select('*').eq('id', id).eq('user_id', auth.id).maybeSingle();
  return error ? fail(error.message) : data ? { data, error: null } : fail('Warranty not found.');
}

export async function createWarranty(input: WarrantyInput): Promise<ServiceResult<WarrantyRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await userId(); if (!auth.id) return fail(auth.error!);
  const linkError = await validateLinks(input.product_id, input.document_id, auth.id); if (linkError) return fail(linkError);
  const normalized = normalizeDuration(input); if (normalized.error) return fail(normalized.error);
  const data = { ...normalized.data, user_id: auth.id } as Database['public']['Tables']['warranties']['Insert'];
  const { data: created, error } = await supabase.from('warranties').insert(data).select('*').single();
  return error ? fail(error.message) : { data: created, error: null };
}

export async function updateWarranty(id: string, input: WarrantyUpdate): Promise<ServiceResult<WarrantyRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await userId(); if (!auth.id) return fail(auth.error!);
  const existing = await getWarranty(id); if (existing.error || !existing.data) return fail(existing.error ?? 'Warranty not found.');
  if (input.product_id || input.document_id !== undefined) {
    const linkError = await validateLinks(input.product_id ?? existing.data.product_id, input.document_id ?? (input.document_id === null ? null : existing.data.document_id), auth.id);
    if (linkError) return fail(linkError);
  }
  const normalized = normalizeDuration({ ...existing.data, ...input }); if (normalized.error) return fail(normalized.error);
  const updateData: WarrantyUpdate = { ...input };
  if (input.warranty_duration_months !== undefined || input.warranty_start_date !== undefined || input.duration_unit !== undefined) {
    updateData.expiry_date = normalized.data.expiry_date as string | null;
    updateData.status = normalized.data.status as string;
  } else if (input.expiry_date !== undefined) {
    updateData.status = normalized.data.status as string;
  }
  const { data, error } = await supabase.from('warranties').update(updateData).eq('id', id).eq('user_id', auth.id).select('*').maybeSingle();
  return error ? fail(error.message) : data ? { data, error: null } : fail('Warranty not found.');
}

export async function deleteWarranty(id: string): Promise<ServiceResult<true>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await userId(); if (!auth.id) return fail(auth.error!);
  const { data, error } = await supabase.from('warranties').delete().eq('id', id).eq('user_id', auth.id).select('id').maybeSingle();
  return error ? fail(error.message) : data ? { data: true, error: null } : fail('Warranty not found.');
}
