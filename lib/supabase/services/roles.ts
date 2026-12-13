import { supabase, supabaseConfigError } from '../client';
import { type ServiceResult } from '../errors';

export type AppRole = 'admin' | 'user';

/**
 * Reads the signed-in user's role from the server (public.get_my_role()).
 * Fails closed: any error, missing function or unexpected value yields 'user'.
 * This is for showing or hiding UI only; every admin operation must be authorized on the server
 * (RLS / security-definer checks using public.is_admin()), never by this value.
 */
export function toAppRole(value: unknown): AppRole {
  return value === 'admin' ? 'admin' : 'user';
}

export async function getMyRole(): Promise<ServiceResult<AppRole>> {
  if (supabaseConfigError) return { data: 'user', error: null };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return { data: 'user', error: null };
  const { data, error } = await supabase.rpc('get_my_role');
  if (error) return { data: 'user', error: null };
  return { data: toAppRole(data), error: null };
}
