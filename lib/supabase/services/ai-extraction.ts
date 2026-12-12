import { supabase, supabaseConfigError } from '../client';
import type { InvoiceExtraction } from '@/lib/ai-extraction/schema';
import type { ServiceResult } from '../errors';

type FunctionReply = { status?: string; data?: InvoiceExtraction; error?: string; result?: unknown };
const failure = <T>(error: string): ServiceResult<T> => ({ data: null, error });

async function invoke(body: Record<string, unknown>): Promise<ServiceResult<FunctionReply>> {
  if (supabaseConfigError) return failure(supabaseConfigError);
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure(authError?.message ?? 'Sign in to process this document.');
  const { data, error } = await supabase.functions.invoke('extract-invoice-data', { body });
  if (error) {
    const context = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
    try {
      const response = await context?.json?.();
      if (response?.error) return failure(response.error);
    } catch { /* Use the safe SDK message below. */ }
    return failure(error.message || 'Invoice extraction failed.');
  }
  return { data: data as FunctionReply, error: null };
}

export async function requestInvoiceExtraction(documentId: string) {
  return invoke({ documentId });
}

export async function cancelInvoiceExtraction(documentId: string) {
  return invoke({ documentId, action: 'cancel' });
}

export async function confirmInvoiceExtraction(documentId: string, payload: InvoiceExtraction) {
  return invoke({ documentId, action: 'confirm', payload });
}
