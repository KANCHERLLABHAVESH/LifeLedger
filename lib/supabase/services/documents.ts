import { supabase, supabaseConfigError } from '../client';
import type { Database, Tables } from '../database.types';
import { type ServiceResult } from '../errors';

export type DocumentRecord = Tables<'documents'>;
type DocumentInsert = Database['public']['Tables']['documents']['Insert'];
type ClientDocumentInsert = Omit<DocumentInsert, 'user_id' | 'id' | 'extraction_status' | 'extracted_text' | 'extraction_error' | 'extraction_started_at' | 'extraction_completed_at' | 'created_at' | 'updated_at'>;
export type NewDocumentInput = Pick<ClientDocumentInsert, 'title' | 'document_type'> & Partial<Omit<ClientDocumentInsert, 'title' | 'document_type'>>;
export type DocumentCreateInput = ClientDocumentInsert;
export type DocumentMetadataUpdate = Pick<Database['public']['Tables']['documents']['Update'], 'title' | 'document_type' | 'seller_name' | 'purchase_date' | 'total_amount' | 'notes'>;
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

/** Checks container/file signatures; picker MIME metadata alone is not trusted. */
export function matchesDocumentSignature(content: ArrayBuffer, mimeType: string): boolean {
  const bytes = new Uint8Array(content);
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n';
  if (mimeType === 'image/webp') return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
  if (mimeType === 'application/pdf') return ascii(bytes, 0, 5) === '%PDF-';
  if (mimeType === 'image/heic') {
    // HEIC uses the ISO Base Media File Format. Look for a HEIC-compatible brand
    // in the major/compatible brand list; generic mif1 alone is ambiguous.
    if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return false;
    const boxSize = (bytes[0] * 0x1000000) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3];
    if (boxSize < 16 || boxSize > bytes.length) return false;
    for (let offset = 8; offset + 4 <= boxSize; offset += 4) {
      if (HEIC_BRANDS.has(ascii(bytes, offset, 4))) return true;
    }
    return false;
  }
  return false;
}

function failure<T>(message: string): ServiceResult<T> {
  return { data: null, error: message };
}

export async function listDocuments(): Promise<ServiceResult<DocumentRecord[]>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to view your documents.');
  const { data, error } = await supabase.from('documents').select('*').eq('user_id', auth.user.id).order('created_at', { ascending: false });
  return error ? failure(error.message) : { data: data ?? [], error: null };
}

export async function getDocument(id: string): Promise<ServiceResult<DocumentRecord>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to view this document.');
  const { data, error } = await supabase.from('documents').select('*').eq('id', id).eq('user_id', auth.user.id).maybeSingle();
  if (error) return failure(error.message);
  return data ? { data, error: null } : failure('Document not found.');
}

export async function createDocument(input: DocumentCreateInput): Promise<ServiceResult<DocumentRecord>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in before creating a document.');
  const { data, error } = await supabase.from('documents').insert({ ...input, user_id: auth.user.id }).select().single();
  return error ? failure(error.message) : { data, error: null };
}

export async function updateDocument(id: string, input: DocumentMetadataUpdate): Promise<ServiceResult<DocumentRecord>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to update this document.');
  const { data, error } = await supabase.from('documents').update(input).eq('id', id).eq('user_id', auth.user.id).select('*').maybeSingle();
  if (error) return failure(error.message);
  return data ? { data, error: null } : failure('Document not found.');
}

/** Deletes metadata first, then removes its private object. A storage failure is reported explicitly. */
export async function deleteDocument(id: string): Promise<ServiceResult<true>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const existing = await getDocument(id);
  if (existing.error !== null) return failure(existing.error);
  if (existing.data === null) return failure('Document not found.');
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to delete this document.');
  const { data, error } = await supabase.from('documents').delete().eq('id', id).eq('user_id', auth.user.id).select('id').maybeSingle();
  if (error) return failure(error.message);
  if (!data) return failure('Document not found.');
  const { error: storageError } = await supabase.storage.from('lifeledger-documents').remove([existing.data.storage_path]);
  if (storageError) return failure(`Document details were deleted, but its private file could not be removed: ${storageError.message}`);
  return { data: true, error: null };
}

export function validateDocumentFile(content: ArrayBuffer, mimeType: string): ServiceResult<true> {
  if (!ALLOWED_MIME_TYPES.has(mimeType)) return failure('Choose a JPG, PNG, WebP, HEIC, or PDF file.');
  if (content.byteLength > MAX_DOCUMENT_BYTES) return failure('Files must be 20 MB or smaller.');
  if (content.byteLength <= 0) return failure('The selected file is empty.');
  if (!matchesDocumentSignature(content, mimeType)) return failure('The selected file contents do not match its file type.');
  return { data: true, error: null };
}

export async function uploadDocumentFile(
  content: ArrayBuffer,
  mimeType: string,
  originalFilename: string,
): Promise<ServiceResult<string>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const validFile = validateDocumentFile(content, mimeType);
  if (validFile.error) return failure(validFile.error);

  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in before uploading a document.');

  const safeFilename = originalFilename.trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document';
  const objectPath = `${auth.user.id}/${Date.now()}-${safeFilename}`;
  const { error } = await supabase.storage.from('lifeledger-documents').upload(objectPath, content, {
    contentType: mimeType,
    upsert: false,
  });
  return error ? failure(error.message) : { data: objectPath, error: null };
}

export async function createDocumentSignedUrl(storagePath: string, expiresInSeconds = 300): Promise<ServiceResult<string>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  if (expiresInSeconds < 1 || expiresInSeconds > 3600) return failure('Signed URL expiry must be between 1 and 3600 seconds.');
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to view this document.');
  if (!storagePath.startsWith(`${auth.user.id}/`)) return failure('This file does not belong to the signed-in user.');
  const { data, error } = await supabase.storage.from('lifeledger-documents').createSignedUrl(storagePath, expiresInSeconds);
  return error ? failure(error.message) : { data: data.signedUrl, error: null };
}

/** Uploads privately, inserts metadata, and compensates by removing the object if insertion fails. */
export async function createDocumentWithFile(
  input: NewDocumentInput,
  content: ArrayBuffer,
  mimeType: string,
  originalFilename: string,
): Promise<ServiceResult<DocumentRecord>> {
  const uploaded = await uploadDocumentFile(content, mimeType, originalFilename);
  if (uploaded.error !== null) return failure(uploaded.error);
  if (uploaded.data === null) return failure('The private file could not be uploaded.');
  // uploadDocumentFile has already checked mimeType against the supported allowlist.
  const created = await createDocument({ ...input, storage_path: uploaded.data, file_type: mimeType as DocumentRecord['file_type'] });
  if (created.error === null && created.data !== null) return created;
  const { error: cleanupError } = await supabase.storage.from('lifeledger-documents').remove([uploaded.data]);
  const creationError = created.error ?? 'Document metadata could not be saved.';
  return failure(cleanupError
    ? `${creationError} The uploaded private file could not be cleaned up: ${cleanupError.message}`
    : creationError);
}
