import { describe, expect, it } from '@jest/globals';
import {
  ADMIN_FORBIDDEN_MESSAGE, ADMIN_SECTIONS, activeAdminSection, adminAccess, adminErrorMessage, adminLabel, adminLayoutMode, auditDateRange,
  auditDetailsText, axisLabel, barFractions, formatBytes, formatDateTime, formatPercent, niceMax, normalizeAdminSearch, pageInfo,
  parseAuditPage, parseDocumentAnalytics, parseOcrAnalytics, parseOverview, parseSystemActivity, parseUserDetail, parseUserPage,
  parseWarrantyAnalytics, resourceView, settleResource, type ResourceResult,
} from '../model';

describe('admin access decisions', () => {
  it('never renders the console on Android or iOS', () => {
    expect(adminAccess({ platform: 'android', signedIn: true, role: 'admin' })).toBe('web_only');
    expect(adminAccess({ platform: 'ios', signedIn: true, role: 'admin' })).toBe('web_only');
  });
  it('waits for the server role, then allows only admins', () => {
    expect(adminAccess({ platform: 'web', signedIn: false, role: null })).toBe('signed_out');
    expect(adminAccess({ platform: 'web', signedIn: true, role: null })).toBe('checking');
    expect(adminAccess({ platform: 'web', signedIn: true, role: 'user' })).toBe('denied');
    expect(adminAccess({ platform: 'web', signedIn: true, role: 'admin' })).toBe('allowed');
  });
  it('maps server denials to a clear message without leaking details', () => {
    expect(adminErrorMessage({ code: '42501', message: 'Administrator access required' })).toBe(ADMIN_FORBIDDEN_MESSAGE);
    expect(adminErrorMessage({ message: 'permission denied for function admin_get_overview' })).toBe(ADMIN_FORBIDDEN_MESSAGE);
    expect(adminErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toMatch(/20261213000200/);
    expect(adminErrorMessage({ message: 'TypeError: Failed to fetch' })).toMatch(/connection/);
    expect(adminErrorMessage({ code: 'XX000', message: 'relation "auth.users" internal detail' })).not.toMatch(/auth\.users/);
    expect(adminErrorMessage(null)).toMatch(/try again/);
  });
});

describe('admin layout and navigation', () => {
  it('uses a sidebar on desktop and a compact bar on tablets', () => {
    expect(adminLayoutMode(1440)).toBe('sidebar');
    expect(adminLayoutMode(1024)).toBe('sidebar');
    expect(adminLayoutMode(820)).toBe('compact');
    expect(adminLayoutMode(390)).toBe('compact');
  });
  it('highlights the right section, including nested user pages', () => {
    expect(activeAdminSection('/admin')).toBe('overview');
    expect(activeAdminSection('/admin/')).toBe('overview');
    expect(activeAdminSection('/admin/users')).toBe('users');
    expect(activeAdminSection('/admin/users/1234')).toBe('users');
    expect(activeAdminSection('/admin/audit')).toBe('audit');
    expect(activeAdminSection('/admin/usersx')).toBe('overview');
  });
  it('keeps every admin link under /admin', () => {
    expect(ADMIN_SECTIONS.map((item) => item.key)).toEqual(['overview', 'users', 'documents', 'ocr', 'warranties', 'activity', 'audit']);
    for (const item of ADMIN_SECTIONS) expect(item.href.startsWith('/admin')).toBe(true);
  });
});

describe('loading and error states', () => {
  const empty: ResourceResult<number> = { token: '', scope: '', loaded: false, data: null, error: null };
  it('loads, then shows data', () => {
    expect(resourceView(empty, 'a#0')).toEqual({ status: 'loading', data: null, error: null, refreshing: false });
    const ok = settleResource(empty, 'a#0', { data: 5, error: null });
    expect(resourceView(ok, 'a#0')).toEqual({ status: 'ready', data: 5, error: null, refreshing: false });
  });
  it('shows an error when the first load fails', () => {
    const failed = settleResource(empty, 'a#0', { data: null, error: ADMIN_FORBIDDEN_MESSAGE });
    expect(resourceView(failed, 'a#0')).toEqual({ status: 'error', data: null, error: ADMIN_FORBIDDEN_MESSAGE, refreshing: false });
    expect(resourceView(settleResource(empty, 'a#0', null), 'a#0').error).toMatch(/try again/);
  });
  it('keeps data visible while refreshing and after a failed refresh', () => {
    const ok = settleResource(empty, 'a#0', { data: 5, error: null }, 'a');
    expect(resourceView(ok, 'a#1', 'a')).toEqual({ status: 'ready', data: 5, error: null, refreshing: true });
    const failed = settleResource(ok, 'a#1', { data: null, error: 'Network down' }, 'a');
    expect(resourceView(failed, 'a#1')).toEqual({ status: 'ready', data: 5, error: 'Network down', refreshing: false });
  });
  it('does not show results from a previous search or filter while a new query loads', () => {
    const previous = settleResource(empty, 'search=alex#0', { data: 5, error: null }, 'search=alex');
    expect(resourceView(previous, 'search=bea#0', 'search=bea')).toEqual({ status: 'loading', data: null, error: null, refreshing: false });
    const failed = settleResource(previous, 'search=bea#0', { data: null, error: 'Network down' }, 'search=bea');
    expect(failed).toMatchObject({ loaded: false, data: null, error: 'Network down', scope: 'search=bea' });
    expect(resourceView(failed, 'search=bea#0', 'search=bea').status).toBe('error');
  });
  it('treats a successful empty result (user not found) as ready', () => {
    const missing = settleResource<number>(empty, 'u#0', { data: null, error: null });
    expect(resourceView(missing, 'u#0').status).toBe('ready');
  });
});

describe('analytics parsing', () => {
  it('reads the overview payload', () => {
    const overview = parseOverview({
      generated_at: '2026-12-13T10:00:00Z', users: { total: 12, today: 2, last_7_days: '5', last_30_days: 9 },
      documents: { total: 40, last_7_days: 3 }, products: { total: 22 },
      warranties: { total: 10, active: 5, expiring: 2, expired: 2, unknown: 1, cancelled: 3 },
      storage: { objects: 50, bytes: 1048576 }, ocr: { complete: 30, failed: 4, pending: 6 },
      registrations_daily: [{ day: '2026-12-12', count: 1 }, { day: '2026-12-13', count: 2 }], documents_daily: [],
    });
    expect(overview.users).toEqual({ total: 12, today: 2, last7Days: 5, last30Days: 9 });
    expect(overview.warranties.expiring).toBe(2);
    expect(overview.ocr.map((item) => item.key)).toEqual(['complete', 'pending', 'failed']);
    expect(overview.registrationsDaily).toEqual([{ date: '2026-12-12', count: 1 }, { date: '2026-12-13', count: 2 }]);
  });
  it('never throws on missing or malformed payloads', () => {
    for (const bad of [null, undefined, 'x', 42, [], { users: 'nope', ocr: [1, 2], registrations_daily: { a: 1 } }]) {
      expect(parseOverview(bad).users.total).toBe(0);
      expect(parseDocumentAnalytics(bad).byType).toEqual([]);
      expect(parseOcrAnalytics(bad).recentFailures).toEqual([]);
      expect(parseWarrantyAnalytics(bad).states.total).toBe(0);
      expect(parseSystemActivity(bad).events).toEqual([]);
      expect(parseUserPage(bad).rows).toEqual([]);
      expect(parseAuditPage(bad).rows).toEqual([]);
      expect(parseUserDetail(bad)).toBeNull();
    }
    expect(parseOverview({ users: { total: 'NaN' } }).users.total).toBe(0);
  });
  it('reads user pages and treats unknown roles and statuses safely', () => {
    const page = parseUserPage({ total: 3, limit: 25, offset: 0, rows: [
      { id: 'u1', email: 'a@example.test', full_name: null, status: 'suspended', role: 'admin', documents: 2 },
      { id: 'u2', status: 'weird', role: 'superuser' },
      { email: 'no-id@example.test' },
    ] });
    expect(page.rows).toHaveLength(2);
    expect(page.rows[0]).toMatchObject({ id: 'u1', status: 'suspended', role: 'admin', documents: 2 });
    expect(page.rows[1]).toMatchObject({ status: 'active', role: 'user' });
  });
  it('reads user details, OCR failures and audit entries', () => {
    const user = parseUserDetail({ id: 'u1', providers: ['google', 3], counts: { documents: 4, devices: 1 }, warranties: { total: 2, expired: 1 }, storage: { bytes: 2048 }, reminders_enabled: false });
    expect(user).toMatchObject({ providers: ['google'], documents: 4, devices: 1, warranties: 2, remindersEnabled: false, storage: { objects: 0, bytes: 2048 } });
    const ocr = parseOcrAnalytics({ ocr_avg_seconds: null, recent_failures: [{ document_id: 'd1', stage: 'invoice_extraction', error: 'timeout' }, { document_id: 'd2', stage: 'other' }] });
    expect(ocr.ocrAvgSeconds).toBeNull();
    expect(ocr.recentFailures.map((item) => item.stage)).toEqual(['invoice_extraction', 'ocr']);
    const audit = parseAuditPage({ total: 1, rows: [{ id: 7, occurred_at: '2026-12-13T00:00:00Z', actor: 'admin', action: 'admin_view_user', outcome: 'viewed', details: { query_length: 5 } }] });
    expect(audit.rows[0]).toMatchObject({ id: 7, action: 'admin_view_user', details: { query_length: 5 } });
    expect(audit.limit).toBe(50);
  });
});

describe('search, pagination and filters', () => {
  it('computes page ranges', () => {
    expect(pageInfo(0, 25, 0)).toEqual({ page: 1, pages: 1, from: 0, to: 0, hasPrevious: false, hasNext: false });
    expect(pageInfo(60, 25, 0)).toEqual({ page: 1, pages: 3, from: 1, to: 25, hasPrevious: false, hasNext: true });
    expect(pageInfo(60, 25, 25)).toMatchObject({ page: 2, from: 26, to: 50, hasPrevious: true, hasNext: true });
    expect(pageInfo(60, 25, 50)).toMatchObject({ page: 3, from: 51, to: 60, hasNext: false });
    expect(pageInfo(10, 0, -5)).toMatchObject({ page: 1, from: 1 });
  });
  it('normalises search text like the server', () => {
    expect(normalizeAdminSearch('  jane   doe  ')).toBe('jane doe');
    expect(normalizeAdminSearch('x'.repeat(300))).toHaveLength(100);
  });
  it('validates audit date filters (UTC, end inclusive)', () => {
    expect(auditDateRange('', '')).toEqual({ from: null, to: null, error: null });
    expect(auditDateRange('2026-12-01', '2026-12-13')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-14T00:00:00.000Z', error: null });
    expect(auditDateRange('12/01/2026', '').error).toMatch(/YYYY-MM-DD/);
    expect(auditDateRange('2026-02-30', '').error).toMatch(/YYYY-MM-DD/);
    expect(auditDateRange('2024-02-29', '').error).toBeNull();
    expect(auditDateRange('2026-12-13', '2026-12-01').error).toMatch(/on or before/);
  });
});

describe('formatting and charts', () => {
  it('formats bytes, percentages and timestamps', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5.0 GB');
    expect(formatPercent(1, 3)).toBe('33%');
    expect(formatPercent(1, 1000)).toBe('<1%');
    expect(formatPercent(1, 0)).toBe('0%');
    expect(formatDateTime('2026-12-13T09:05:00Z')).toBe('2026-12-13 09:05 UTC');
    expect(formatDateTime('garbage')).toBe('—');
  });
  it('labels known keys and humanises unknown ones', () => {
    expect(adminLabel('application/pdf')).toBe('PDF');
    expect(adminLabel('admin_view_user')).toBe('Viewed user');
    expect(adminLabel('brand_new_state')).toBe('Brand new state');
    expect(adminLabel(null)).toBe('—');
  });
  it('scales bars to a nice axis maximum and keeps small values visible', () => {
    expect(niceMax([])).toBe(1);
    expect(niceMax([0, 0])).toBe(1);
    expect(niceMax([3, 7])).toBe(10);
    expect(niceMax([120])).toBe(200);
    expect(barFractions([0, 5, 10])).toEqual([0, 0.5, 1]);
    expect(barFractions([1, 1000])[0]).toBeGreaterThan(0);
  });
  it('labels axes in UTC', () => {
    expect(axisLabel('2026-12-01', 'day')).toBe('1 Dec');
    expect(axisLabel('2026-12-01', 'month')).toBe('Dec 26');
  });
  it('renders audit details compactly', () => {
    expect(auditDetailsText({})).toBe('—');
    expect(auditDetailsText({ query_length: 5 })).toBe('query length: 5');
  });
});
