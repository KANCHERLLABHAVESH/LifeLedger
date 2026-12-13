import { supabase, supabaseConfigError } from '../client';
import { type ServiceResult } from '../errors';
import {
  adminErrorMessage, normalizeAdminSearch, parseDocumentAnalytics, parseOcrAnalytics, parseOverview, parseSystemActivity,
  parseAuditPage, parseUserDetail, parseUserPage, parseWarrantyAnalytics,
  type AdminDocumentAnalytics, type AdminOcrAnalytics, type AdminOverview, type AdminSystemActivity, type AdminUserDetail,
  type AdminUserRow, type AdminWarrantyAnalytics, type AuditEntry, type Page,
} from '@/lib/admin/model';

/**
 * Web admin dashboard data. Every call goes through a SECURITY DEFINER RPC that verifies
 * public.is_admin() for the caller's session on the server (migration 20261213000200); nothing here
 * reads admin data from tables directly, sends a user id to identify the caller, or uses a service key.
 * A non-admin session gets SQLSTATE 42501, surfaced as ADMIN_FORBIDDEN_MESSAGE.
 */

type RpcError = { message: string; code?: string } | null;
type AdminRpc =
  | 'admin_get_overview' | 'admin_list_users' | 'admin_get_user' | 'admin_get_document_analytics'
  | 'admin_get_ocr_analytics' | 'admin_get_warranty_analytics' | 'admin_get_system_activity' | 'admin_list_audit_log';

async function callAdmin<T>(name: AdminRpc, args: Record<string, unknown>, parse: (value: unknown) => T): Promise<ServiceResult<T>> {
  if (supabaseConfigError) return { data: null, error: supabaseConfigError };
  try {
    const { data, error } = await (supabase.rpc as unknown as (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>)(name, args);
    if (error) return { data: null, error: adminErrorMessage(error) };
    return { data: parse(data), error: null };
  } catch (cause) {
    return { data: null, error: adminErrorMessage({ message: cause instanceof Error ? cause.message : 'network error' }) };
  }
}

export const USER_PAGE_SIZE = 25;
export const AUDIT_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getAdminOverview(): Promise<ServiceResult<AdminOverview>> {
  return callAdmin('admin_get_overview', {}, parseOverview);
}

export function listAdminUsers(input: { search?: string; page?: number }): Promise<ServiceResult<Page<AdminUserRow>>> {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const search = normalizeAdminSearch(input.search ?? '');
  return callAdmin('admin_list_users', { p_search: search || null, p_limit: USER_PAGE_SIZE, p_offset: (page - 1) * USER_PAGE_SIZE }, parseUserPage);
}

export async function getAdminUser(userId: string): Promise<ServiceResult<AdminUserDetail | null>> {
  if (!UUID.test(userId)) return { data: null, error: 'That user link is not valid.' };
  return callAdmin('admin_get_user', { p_user_id: userId }, parseUserDetail);
}

export function getAdminDocumentAnalytics(days = 30): Promise<ServiceResult<AdminDocumentAnalytics>> {
  return callAdmin('admin_get_document_analytics', { p_days: days }, parseDocumentAnalytics);
}

export function getAdminOcrAnalytics(): Promise<ServiceResult<AdminOcrAnalytics>> {
  return callAdmin('admin_get_ocr_analytics', {}, parseOcrAnalytics);
}

export function getAdminWarrantyAnalytics(): Promise<ServiceResult<AdminWarrantyAnalytics>> {
  return callAdmin('admin_get_warranty_analytics', {}, parseWarrantyAnalytics);
}

export function getAdminSystemActivity(): Promise<ServiceResult<AdminSystemActivity>> {
  return callAdmin('admin_get_system_activity', {}, parseSystemActivity);
}

export function listAdminAuditLog(input: { action?: string | null; outcome?: string | null; search?: string; from?: string | null; to?: string | null; page?: number }): Promise<ServiceResult<Page<AuditEntry>>> {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const search = normalizeAdminSearch(input.search ?? '');
  return callAdmin('admin_list_audit_log', {
    p_action: input.action || null, p_outcome: input.outcome || null, p_search: search || null,
    p_from: input.from ?? null, p_to: input.to ?? null, p_limit: AUDIT_PAGE_SIZE, p_offset: (page - 1) * AUDIT_PAGE_SIZE,
  }, parseAuditPage);
}
