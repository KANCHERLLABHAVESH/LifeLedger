/**
 * Pure helpers for the web admin dashboard: defensive parsing of the admin RPC payloads, formatting,
 * pagination and access decisions. No I/O, so everything here is unit-tested.
 *
 * Authorization never depends on this file. Every admin RPC checks public.is_admin() on the server
 * (migration 20261213000200); the client-side gate below only decides what to render.
 */

// ---------------------------------------------------------------------------------------------
// Access and layout
// ---------------------------------------------------------------------------------------------

export type AdminAccess = 'checking' | 'web_only' | 'signed_out' | 'denied' | 'allowed';

/**
 * Which admin screen state to show. Native apps never render the dashboard (it is a web console);
 * on web the role comes from the server's get_my_role(), which fails closed to 'user'.
 */
export function adminAccess(input: { platform: string; signedIn: boolean; role: 'admin' | 'user' | null }): AdminAccess {
  if (input.platform !== 'web') return 'web_only';
  if (!input.signedIn) return 'signed_out';
  if (input.role === null) return 'checking';
  return input.role === 'admin' ? 'allowed' : 'denied';
}

export type AdminLayoutMode = 'sidebar' | 'compact';
/** Full sidebar on desktop; a top bar with a horizontally scrolling section list on tablets and narrower. */
export function adminLayoutMode(width: number): AdminLayoutMode {
  return width >= 1024 ? 'sidebar' : 'compact';
}

export type AdminSection = { key: string; label: string; href: string; icon: string };
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: 'overview', label: 'Overview', href: '/admin', icon: 'grid-outline' },
  { key: 'users', label: 'Users', href: '/admin/users', icon: 'people-outline' },
  { key: 'documents', label: 'Documents', href: '/admin/documents', icon: 'document-text-outline' },
  { key: 'ocr', label: 'OCR monitoring', href: '/admin/ocr', icon: 'scan-outline' },
  { key: 'warranties', label: 'Warranties', href: '/admin/warranties', icon: 'shield-checkmark-outline' },
  { key: 'activity', label: 'System activity', href: '/admin/activity', icon: 'pulse-outline' },
  { key: 'audit', label: 'Audit log', href: '/admin/audit', icon: 'list-outline' },
];

/** Active section for a pathname ("/admin/users/123" -> users). */
export function activeAdminSection(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/';
  const match = [...ADMIN_SECTIONS].filter((item) => item.href !== '/admin').find((item) => path === item.href || path.startsWith(`${item.href}/`));
  return match?.key ?? 'overview';
}

// ---------------------------------------------------------------------------------------------
// Resource state (used by useAdminResource)
// ---------------------------------------------------------------------------------------------

export type ResourceResult<T> = { token: string; scope: string; loaded: boolean; data: T | null; error: string | null };
export type ResourceView<T> = { status: 'loading' | 'error' | 'ready'; data: T | null; error: string | null; refreshing: boolean };

/**
 * What a page shows for the latest settled result and the currently requested token (key + reload
 * count). Before the first success it is loading, then error; once loaded, data stays visible while a
 * refresh is in flight and after a failed refresh (with the error shown as a notice).
 */
export function resourceView<T>(result: ResourceResult<T>, token: string, scope = result.scope): ResourceView<T> {
  if (result.scope !== scope) return { status: 'loading', data: null, error: null, refreshing: false };
  const inFlight = result.token !== token;
  return {
    status: result.loaded ? 'ready' : inFlight ? 'loading' : 'error',
    data: result.data,
    error: inFlight ? null : result.error,
    refreshing: inFlight && result.loaded,
  };
}

/** Next settled result: success replaces the data; failure keeps the last good data. */
export function settleResource<T>(previous: ResourceResult<T>, token: string, value: { data: T | null; error: string | null } | null, scope = previous.scope): ResourceResult<T> {
  if (value && value.error === null) return { token, scope, loaded: true, data: value.data, error: null };
  const sameScope = previous.scope === scope;
  return { token, scope, loaded: sameScope && previous.loaded, data: sameScope ? previous.data : null, error: value?.error ?? 'Something went wrong. Please try again.' };
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export const ADMIN_FORBIDDEN_MESSAGE = 'This account does not have administrator access.';

/** Maps a PostgREST/RPC error to a safe message. 42501 means the server denied admin access. */
export function adminErrorMessage(error: { message?: string; code?: string } | null | undefined): string {
  if (!error) return 'Something went wrong. Please try again.';
  if (error.code === '42501' || /administrator access required|permission denied/i.test(error.message ?? '')) return ADMIN_FORBIDDEN_MESSAGE;
  if (error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? '')) {
    return 'The admin analytics functions are not installed on this database yet (migration 20261213000200).';
  }
  if (/fetch|network/i.test(error.message ?? '')) return 'Could not reach the server. Check your connection and try again.';
  return 'The server could not load this data. Please try again.';
}

// ---------------------------------------------------------------------------------------------
// Parsing (the server returns jsonb; never trust its shape blindly)
// ---------------------------------------------------------------------------------------------

type Json = unknown;
const obj = (value: Json): Record<string, Json> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, Json> : {});
const arr = (value: Json): Json[] => (Array.isArray(value) ? value : []);
export function num(value: Json): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}
const str = (value: Json): string | null => (typeof value === 'string' && value.length ? value : null);

export type CountPoint = { key: string; count: number };
export type SeriesPoint = { date: string; count: number };
const series = (value: Json, key: 'day' | 'month'): SeriesPoint[] => arr(value).map((item) => ({ date: str(obj(item)[key]) ?? '', count: num(obj(item).count) })).filter((item) => item.date);
const counts = (value: Json): CountPoint[] => arr(value).map((item) => ({ key: str(obj(item).key) ?? 'unknown', count: num(obj(item).count) }));
const countMap = (value: Json): CountPoint[] => Object.entries(obj(value)).map(([key, count]) => ({ key, count: num(count) })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

export type WarrantyStates = { total: number; active: number; expiring: number; expired: number; unknown: number; cancelled: number };
const states = (value: Json): WarrantyStates => {
  const o = obj(value);
  return { total: num(o.total), active: num(o.active), expiring: num(o.expiring), expired: num(o.expired), unknown: num(o.unknown), cancelled: num(o.cancelled) };
};

export type AdminOverview = {
  generatedAt: string | null;
  users: { total: number; today: number; last7Days: number; last30Days: number };
  documents: { total: number; last7Days: number };
  products: number;
  warranties: WarrantyStates;
  storage: { objects: number; bytes: number };
  ocr: CountPoint[];
  registrationsDaily: SeriesPoint[];
  documentsDaily: SeriesPoint[];
};
export function parseOverview(value: Json): AdminOverview {
  const o = obj(value); const users = obj(o.users); const documents = obj(o.documents); const storage = obj(o.storage);
  return {
    generatedAt: str(o.generated_at),
    users: { total: num(users.total), today: num(users.today), last7Days: num(users.last_7_days), last30Days: num(users.last_30_days) },
    documents: { total: num(documents.total), last7Days: num(documents.last_7_days) },
    products: num(obj(o.products).total),
    warranties: states(o.warranties),
    storage: { objects: num(storage.objects), bytes: num(storage.bytes) },
    ocr: countMap(o.ocr),
    registrationsDaily: series(o.registrations_daily, 'day'),
    documentsDaily: series(o.documents_daily, 'day'),
  };
}

export type AccountStatus = 'active' | 'unconfirmed' | 'suspended' | 'deleted';
const accountStatus = (value: Json): AccountStatus => (value === 'unconfirmed' || value === 'suspended' || value === 'deleted' ? value : 'active');

export type AdminUserRow = {
  id: string; email: string | null; fullName: string | null; createdAt: string | null; lastSignInAt: string | null;
  status: AccountStatus; role: 'admin' | 'user'; documents: number; products: number; warranties: number;
};
export type Page<T> = { total: number; limit: number; offset: number; rows: T[] };
export function parseUserPage(value: Json): Page<AdminUserRow> {
  const o = obj(value);
  return {
    total: num(o.total), limit: num(o.limit) || 25, offset: num(o.offset),
    rows: arr(o.rows).map((item): AdminUserRow => {
      const r = obj(item);
      return {
        id: str(r.id) ?? '', email: str(r.email), fullName: str(r.full_name), createdAt: str(r.created_at), lastSignInAt: str(r.last_sign_in_at),
        status: accountStatus(r.status), role: r.role === 'admin' ? 'admin' : 'user',
        documents: num(r.documents), products: num(r.products), warranties: num(r.warranties),
      };
    }).filter((row) => row.id),
  };
}

export type AdminUserDetail = AdminUserRow & {
  emailConfirmedAt: string | null; providers: string[]; preferredCurrency: string | null; dateFormat: string | null;
  timezone: string | null; remindersEnabled: boolean | null; devices: number; warrantyStates: WarrantyStates;
  storage: { objects: number; bytes: number };
};
export function parseUserDetail(value: Json): AdminUserDetail | null {
  const r = obj(value);
  const id = str(r.id);
  if (!id) return null;
  const countsObj = obj(r.counts); const warranties = states(r.warranties); const storage = obj(r.storage);
  return {
    id, email: str(r.email), fullName: str(r.full_name), createdAt: str(r.created_at), lastSignInAt: str(r.last_sign_in_at),
    status: accountStatus(r.status), role: r.role === 'admin' ? 'admin' : 'user',
    documents: num(countsObj.documents), products: num(countsObj.products), warranties: warranties.total,
    emailConfirmedAt: str(r.email_confirmed_at), providers: arr(r.providers).filter((item): item is string => typeof item === 'string'),
    preferredCurrency: str(r.preferred_currency), dateFormat: str(r.date_format), timezone: str(r.timezone),
    remindersEnabled: typeof r.reminders_enabled === 'boolean' ? r.reminders_enabled : null,
    devices: num(countsObj.devices), warrantyStates: warranties, storage: { objects: num(storage.objects), bytes: num(storage.bytes) },
  };
}

export type RecentDocument = { createdAt: string; documentType: string; fileType: string; ocrStatus: string; aiStatus: string };
export type AdminDocumentAnalytics = {
  days: number; total: number; byType: CountPoint[]; byFileType: CountPoint[];
  storage: { objects: number; bytes: number; usersWithFiles: number }; uploadsDaily: SeriesPoint[]; recent: RecentDocument[];
};
export function parseDocumentAnalytics(value: Json): AdminDocumentAnalytics {
  const o = obj(value); const storage = obj(o.storage);
  return {
    days: num(o.days) || 30, total: num(o.total), byType: counts(o.by_type), byFileType: counts(o.by_file_type),
    storage: { objects: num(storage.objects), bytes: num(storage.bytes), usersWithFiles: num(storage.users_with_files) },
    uploadsDaily: series(o.uploads_daily, 'day'),
    recent: arr(o.recent).map((item) => {
      const r = obj(item);
      return { createdAt: str(r.created_at) ?? '', documentType: str(r.document_type) ?? 'other', fileType: str(r.file_type) ?? '', ocrStatus: str(r.ocr_status) ?? 'pending', aiStatus: str(r.ai_status) ?? 'not_requested' };
    }),
  };
}

export type ProcessingFailure = { documentId: string; stage: 'ocr' | 'invoice_extraction'; failedAt: string | null; error: string | null };
export type AdminOcrAnalytics = {
  ocr: CountPoint[]; ai: CountPoint[]; ocrAvgSeconds: number | null;
  last7Days: { ocrComplete: number; ocrFailed: number; aiConfirmed: number; aiFailed: number };
  stuckProcessing: number; recentFailures: ProcessingFailure[];
};
export function parseOcrAnalytics(value: Json): AdminOcrAnalytics {
  const o = obj(value); const last = obj(o.last_7_days);
  return {
    ocr: countMap(o.ocr), ai: countMap(o.ai),
    ocrAvgSeconds: o.ocr_avg_seconds === null || o.ocr_avg_seconds === undefined ? null : num(o.ocr_avg_seconds),
    last7Days: { ocrComplete: num(last.ocr_complete), ocrFailed: num(last.ocr_failed), aiConfirmed: num(last.ai_confirmed), aiFailed: num(last.ai_failed) },
    stuckProcessing: num(o.stuck_processing),
    recentFailures: arr(o.recent_failures).map((item) => {
      const r = obj(item);
      return { documentId: str(r.document_id) ?? '', stage: r.stage === 'invoice_extraction' ? 'invoice_extraction' as const : 'ocr' as const, failedAt: str(r.failed_at), error: str(r.error) };
    }),
  };
}

export type AdminWarrantyAnalytics = {
  states: WarrantyStates; expiryBuckets: CountPoint[]; byType: CountPoint[]; createdMonthly: SeriesPoint[]; expiringMonthly: SeriesPoint[];
};
export function parseWarrantyAnalytics(value: Json): AdminWarrantyAnalytics {
  const o = obj(value);
  return { states: states(o.states), expiryBuckets: counts(o.expiry_buckets), byType: counts(o.by_type), createdMonthly: series(o.created_monthly, 'month'), expiringMonthly: series(o.expiring_monthly, 'month') };
}

export type ActivityEvent = { at: string; kind: string; detail: string | null };
export type AdminSystemActivity = {
  notifications: { byStatus: CountPoint[]; sent7Days: number; failed7Days: number; pushRetriesPending: number; unread: number };
  devices: CountPoint[];
  recentNotificationFailures: Array<{ at: string | null; status: string; attempts: number; error: string | null }>;
  events: ActivityEvent[];
};
export function parseSystemActivity(value: Json): AdminSystemActivity {
  const o = obj(value); const n = obj(o.notifications);
  return {
    notifications: { byStatus: countMap(n.by_status), sent7Days: num(n.sent_7_days), failed7Days: num(n.failed_7_days), pushRetriesPending: num(n.push_retries_pending), unread: num(n.unread) },
    devices: countMap(o.devices),
    recentNotificationFailures: arr(o.recent_notification_failures).map((item) => {
      const r = obj(item);
      return { at: str(r.at), status: str(r.status) ?? 'failed', attempts: num(r.attempts), error: str(r.error) };
    }),
    events: arr(o.events).map((item) => ({ at: str(obj(item).at) ?? '', kind: str(obj(item).kind) ?? 'event', detail: str(obj(item).detail) })).filter((item) => item.at),
  };
}

export type AuditEntry = {
  id: number; occurredAt: string; actor: string; actorUserId: string | null; actorEmail: string | null; action: string; outcome: string;
  targetUserId: string | null; targetEmail: string | null; details: Record<string, unknown>;
};
export function parseAuditPage(value: Json): Page<AuditEntry> {
  const o = obj(value);
  return {
    total: num(o.total), limit: num(o.limit) || 50, offset: num(o.offset),
    rows: arr(o.rows).map((item) => {
      const r = obj(item);
      return {
        id: num(r.id), occurredAt: str(r.occurred_at) ?? '', actor: str(r.actor) ?? 'system', actorUserId: str(r.actor_user_id), actorEmail: str(r.actor_email),
        action: str(r.action) ?? '', outcome: str(r.outcome) ?? '', targetUserId: str(r.target_user_id), targetEmail: str(r.target_email), details: obj(r.details),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Pagination and search
// ---------------------------------------------------------------------------------------------

export type PageInfo = { page: number; pages: number; from: number; to: number; hasPrevious: boolean; hasNext: boolean };
export function pageInfo(total: number, limit: number, offset: number): PageInfo {
  const safeLimit = Math.max(1, Math.floor(limit) || 1);
  const safeTotal = Math.max(0, Math.floor(total) || 0);
  const safeOffset = Math.max(0, Math.floor(offset) || 0);
  const pages = Math.max(1, Math.ceil(safeTotal / safeLimit));
  const page = Math.min(pages, Math.floor(safeOffset / safeLimit) + 1);
  return {
    page, pages,
    from: safeTotal === 0 ? 0 : Math.min(safeTotal, safeOffset + 1),
    to: Math.min(safeTotal, safeOffset + safeLimit),
    hasPrevious: safeOffset > 0,
    hasNext: safeOffset + safeLimit < safeTotal,
  };
}

/** Trims and caps search text the same way the server does (100 characters). */
export function normalizeAdminSearch(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 100);
}

/** Date filter for the audit log: inclusive "from" day start and exclusive next-day "to", in UTC. */
export function auditDateRange(from: string, to: string): { from: string | null; to: string | null; error: string | null } {
  const valid = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const fromValue = from.trim(); const toValue = to.trim();
  if (fromValue && !valid(fromValue)) return { from: null, to: null, error: 'Use YYYY-MM-DD for the start date.' };
  if (toValue && !valid(toValue)) return { from: null, to: null, error: 'Use YYYY-MM-DD for the end date.' };
  if (fromValue && toValue && fromValue > toValue) return { from: null, to: null, error: 'The start date must be on or before the end date.' };
  const nextDay = (value: string) => new Date(Date.parse(`${value}T00:00:00Z`) + 86_400_000).toISOString();
  return { from: fromValue ? `${fromValue}T00:00:00.000Z` : null, to: toValue ? nextDay(toValue) : null, error: null };
}

// ---------------------------------------------------------------------------------------------
// Formatting and labels
// ---------------------------------------------------------------------------------------------

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(part: number, whole: number): string {
  if (!whole) return '0%';
  const value = (part / whole) * 100;
  return `${value > 0 && value < 1 ? '<1' : Math.round(value)}%`;
}

export function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)} UTC`;
}

export function formatDay(value: string | null): string {
  return value ? value.slice(0, 10) : '—';
}

export function shortId(id: string | null): string {
  return id ? id.slice(0, 8) : '—';
}

const LABELS: Record<string, string> = {
  // OCR / extraction states
  pending: 'Pending', processing: 'Processing', complete: 'Complete', failed: 'Failed', not_requested: 'Not requested',
  review: 'Awaiting review', cancelled: 'Cancelled', confirmed: 'Confirmed',
  // Notification states
  scheduled: 'Scheduled', sent: 'Sent',
  // Document types
  invoice: 'Invoices', receipt: 'Receipts', warranty: 'Warranty cards', other: 'Other',
  // File types
  'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/heic': 'HEIC',
  // Warranty types and buckets
  manufacturer: 'Manufacturer', extended: 'Extended', additional: 'Additional', unspecified: 'Not specified',
  '0-7': '0–7 days', '8-30': '8–30 days', '31-90': '31–90 days', '91-365': '91–365 days', '365+': 'Over a year',
  // Platforms
  android: 'Android', ios: 'iOS', web: 'Web browsers',
  // Events
  user_registered: 'New account registered', document_uploaded: 'Document uploaded', warranty_created: 'Warranty added',
  ocr_failed: 'OCR failed', invoice_extraction_failed: 'Invoice extraction failed', reminder_failed: 'Reminder delivery failed',
  admin_action: 'Admin action',
  // Audit actions and outcomes
  admin_bootstrap: 'Admin bootstrap', admin_view_user: 'Viewed user', admin_search_users: 'Searched users',
  granted: 'Granted', already_admin: 'Already admin', missing_user: 'User not found', email_unconfirmed: 'Email unconfirmed',
  invalid_email: 'Invalid email', viewed: 'Viewed', not_found: 'Not found', searched: 'Searched',
};
export function adminLabel(key: string | null | undefined): string {
  if (!key) return '—';
  return LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

export const AUDIT_ACTIONS = ['admin_bootstrap', 'admin_view_user', 'admin_search_users'] as const;
export const AUDIT_OUTCOMES = ['granted', 'already_admin', 'missing_user', 'email_unconfirmed', 'invalid_email', 'viewed', 'not_found', 'searched'] as const;

export type Tone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export function accountStatusTone(status: AccountStatus): Tone {
  return status === 'active' ? 'success' : status === 'unconfirmed' ? 'warning' : status === 'suspended' ? 'danger' : 'neutral';
}
export function processingTone(status: string): Tone {
  if (status === 'complete' || status === 'confirmed' || status === 'sent' || status === 'viewed' || status === 'granted') return 'success';
  if (status === 'failed' || status === 'invalid_email' || status === 'missing_user') return 'danger';
  if (status === 'processing' || status === 'pending' || status === 'review' || status === 'scheduled') return 'warning';
  return 'neutral';
}

/** Renders audit details as short "key: value" pairs (values are already non-sensitive by design). */
export function auditDetailsText(details: Record<string, unknown>): string {
  const entries = Object.entries(details).slice(0, 6).map(([key, value]) => `${key.replace(/_/g, ' ')}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  return entries.length ? entries.join(' · ').slice(0, 300) : '—';
}

// ---------------------------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------------------------

/** "Nice" axis maximum (1, 2, 5 × 10^n) at or above the largest value; at least 1. */
export function niceMax(values: readonly number[]): number {
  const max = Math.max(0, ...values.filter(Number.isFinite));
  if (max <= 1) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 5, 10].find((factor) => factor * magnitude >= max) ?? 10;
  return step * magnitude;
}

/** Bar heights as fractions of the axis maximum; non-zero values get a visible minimum. */
export function barFractions(values: readonly number[], minimum = 0.02): number[] {
  const max = niceMax(values);
  return values.map((value) => (value > 0 ? Math.max(minimum, value / max) : 0));
}

/** Sum of a series, for chart captions. */
export function seriesTotal(points: readonly { count: number }[]): number {
  return points.reduce((sum, point) => sum + point.count, 0);
}

/** Short axis label: "12 Dec" for days, "Dec 26" for months. */
export function axisLabel(date: string, unit: 'day' | 'month'): string {
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  const month = parsed.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return unit === 'day' ? `${parsed.getUTCDate()} ${month}` : `${month} ${String(parsed.getUTCFullYear()).slice(2)}`;
}
