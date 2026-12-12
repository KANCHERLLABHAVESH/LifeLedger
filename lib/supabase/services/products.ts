import { supabase, supabaseConfigError } from '../client';
import type { Database, Tables } from '../database.types';
import { type ServiceResult } from '../errors';
import { matchesDocumentSignature } from './documents';

export type ProductRecord = Tables<'products'>;
export type ProductInput = Omit<Database['public']['Tables']['products']['Insert'], 'user_id' | 'id'>;
export type ProductUpdate = Omit<Database['public']['Tables']['products']['Update'], 'id' | 'user_id' | 'created_at' | 'updated_at'>;
const fail = <T>(error: string): ServiceResult<T> => ({ data: null, error });

async function currentUser() {
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? { user: null, error: error?.message ?? 'Sign in to manage products.' } : { user: data.user, error: null };
}

async function verifyDocument(documentId: string | null | undefined, userId: string): Promise<string | null> {
  if (!documentId) return null;
  const { data, error } = await supabase.from('documents').select('id').eq('id', documentId).eq('user_id', userId).maybeSingle();
  return error?.message ?? (!data ? 'Choose a document that belongs to your account.' : null);
}

export async function listProducts(): Promise<ServiceResult<ProductRecord[]>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.from('products').select('*').eq('user_id', auth.user.id).order('created_at', { ascending: false });
  return error ? fail(error.message) : { data: data ?? [], error: null };
}

export async function getProduct(id: string): Promise<ServiceResult<ProductRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.from('products').select('*').eq('id', id).eq('user_id', auth.user.id).maybeSingle();
  return error ? fail(error.message) : data ? { data, error: null } : fail('Product not found.');
}

export async function createProduct(input: ProductInput): Promise<ServiceResult<ProductRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const ownershipError = await verifyDocument(input.document_id, auth.user.id); if (ownershipError) return fail(ownershipError);
  const { data, error } = await supabase.from('products').insert({ ...input, user_id: auth.user.id }).select('*').single();
  if (error && input.product_image_path) {
    const { error: cleanupError } = await supabase.storage.from('lifeledger-documents').remove([input.product_image_path]);
    return fail(cleanupError ? `${error.message} The uploaded product image could not be cleaned up: ${cleanupError.message}` : error.message);
  }
  return error ? fail(error.message) : { data, error: null };
}

export async function updateProduct(id: string, input: ProductUpdate): Promise<ServiceResult<ProductRecord>> {
  if (supabaseConfigError) return fail(supabaseConfigError);
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  if (input.document_id !== undefined) { const ownershipError = await verifyDocument(input.document_id, auth.user.id); if (ownershipError) return fail(ownershipError); }
  const existing = input.product_image_path === undefined ? await getProduct(id) : null;
  if (existing?.error || (existing && !existing.data)) return fail(existing?.error ?? 'Product not found.');
  const { data, error } = await supabase.from('products').update(input).eq('id', id).eq('user_id', auth.user.id).select('*').maybeSingle();
  if (error) {
    if (input.product_image_path && input.product_image_path !== existing?.data?.product_image_path) {
      const { error: cleanupError } = await supabase.storage.from('lifeledger-documents').remove([input.product_image_path]);
      return fail(cleanupError ? `${error.message} The uploaded product image could not be cleaned up: ${cleanupError.message}` : error.message);
    }
    return fail(error.message);
  }
  if (data && existing?.data?.product_image_path && input.product_image_path !== undefined && existing.data.product_image_path !== input.product_image_path) {
    const { error: cleanupError } = await supabase.storage.from('lifeledger-documents').remove([existing.data.product_image_path]);
    if (cleanupError) return fail(`Product details were saved, but the previous image could not be removed: ${cleanupError.message}`);
  }
  return data ? { data, error: null } : fail('Product not found.');
}

export async function deleteProduct(id: string): Promise<ServiceResult<true>> {
  const existing = await getProduct(id); if (existing.error || !existing.data) return fail(existing.error ?? 'Product not found.');
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const { data, error } = await supabase.from('products').delete().eq('id', id).eq('user_id', auth.user.id).select('id').maybeSingle();
  if (error) return fail(error.message); if (!data) return fail('Product not found.');
  if (existing.data.product_image_path) {
    const { error: storageError } = await supabase.storage.from('lifeledger-documents').remove([existing.data.product_image_path]);
    if (storageError) return fail(`Product was deleted, but its image could not be removed: ${storageError.message}`);
  }
  return { data: true, error: null };
}

export async function uploadProductImage(content: ArrayBuffer, mimeType: string, filename: string): Promise<ServiceResult<string>> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) || content.byteLength > 20 * 1024 * 1024 || content.byteLength === 0 || !matchesDocumentSignature(content, mimeType)) return fail('Choose a valid JPEG, PNG, or WebP image up to 20 MiB.');
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'product-image';
  const path = `${auth.user.id}/product-images/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from('lifeledger-documents').upload(path, content, { contentType: mimeType, upsert: false });
  return error ? fail(error.message) : { data: path, error: null };
}

export async function createProductImageSignedUrl(path: string): Promise<ServiceResult<string>> {
  const auth = await currentUser(); if (!auth.user) return fail(auth.error!);
  if (!path.startsWith(`${auth.user.id}/product-images/`)) return fail('This image does not belong to your account.');
  const { data, error } = await supabase.storage.from('lifeledger-documents').createSignedUrl(path, 300);
  return error ? fail(error.message) : { data: data.signedUrl, error: null };
}
