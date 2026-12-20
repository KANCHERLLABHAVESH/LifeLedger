import { describe, expect, it } from '@jest/globals';

// Static checks over source files. Jest runs in Node; declared locally because the app does not depend on @types/node.
declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;
const fs = require('fs') as { readFileSync: (p: string, e: string) => string; readdirSync: (p: string) => string[]; statSync: (p: string) => { isDirectory(): boolean } };
const path = require('path') as { join: (...p: string[]) => string };
const root = path.join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const walk = (dir: string): string[] => fs.readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return fs.statSync(full).isDirectory() ? walk(full) : full.endsWith('.tsx') || full.endsWith('.ts') ? [full] : [];
});
const adminFiles = [...walk(path.join(root, 'src', 'app', 'admin')), ...walk(path.join(root, 'src', 'components', 'admin'))];

describe('admin route protection', () => {
  it('registers /admin only inside the signed-in guard', () => {
    const layout = read('src', 'app', '_layout.tsx');
    const signedInBlock = layout.slice(layout.indexOf('<Stack.Protected guard={signedIn}>'), layout.indexOf('</Stack.Protected>'));
    expect(signedInBlock).toContain('<Stack.Screen name="admin" />');
    const signedOutBlock = layout.slice(layout.indexOf('<Stack.Protected guard={!signedIn}>'));
    expect(signedOutBlock.slice(0, signedOutBlock.indexOf('</Stack.Protected>'))).not.toContain('admin');
  });

  it('renders the console only after the server role check allows it', () => {
    const gate = read('src', 'app', 'admin', '_layout.tsx');
    expect(gate).toMatch(/getMyRole\(\)/);
    expect(gate).toMatch(/adminAccess\(\{ platform: Platform\.OS, signedIn: Boolean\(userId\), role \}\)/);
    expect(gate).toMatch(/if \(access === 'allowed'\) \{\s*return <AdminShell>/);
    // A role checked for a different (previous) user is never reused.
    expect(gate).toMatch(/checked && checked\.userId === userId \? checked\.role : null/);
  });

  it('fails closed when the role cannot be read', () => {
    const roles = read('lib', 'supabase', 'services', 'roles.ts');
    expect(roles).toMatch(/if \(error\) return \{ data: 'user', error: null \};/);
    expect(roles).toMatch(/return value === 'admin' \? 'admin' : 'user';/);
  });
});

describe('admin data access boundaries', () => {
  it('admin screens read data only through the admin service (server-checked RPCs)', () => {
    for (const file of adminFiles) {
      const source = fs.readFileSync(file, 'utf8');
      expect({ file, hit: source.match(/supabase\.from\(|supabase\.storage|createSignedUrl|lib\/supabase\/client|service_role|SERVICE_ROLE|serviceRole/)?.[0] ?? null }).toEqual({ file, hit: null });
    }
  });

  it('the admin service only calls admin_* RPCs and never touches tables or storage', () => {
    const service = read('lib', 'supabase', 'services', 'admin.ts');
    expect(service).not.toMatch(/\.from\(|\.storage|createSignedUrl/);
    const rpcNames = [...service.matchAll(/callAdmin\('([a-z_]+)'/g)].map((match) => match[1]);
    expect(rpcNames.length).toBe(8);
    for (const name of rpcNames) expect(name.startsWith('admin_')).toBe(true);
  });

  it('no client source contains a service-role key reference', () => {
    for (const file of [...walk(path.join(root, 'src')), ...walk(path.join(root, 'lib'))].filter((f) => !/__tests__/.test(f))) {
      expect({ file, hit: /SUPABASE_SERVICE_ROLE_KEY|sb_secret_/.test(fs.readFileSync(file, 'utf8')) }).toEqual({ file, hit: false });
    }
  });
});

describe('database role and audit protections', () => {
  const sql = read('supabase', 'migrations', '20261212001000_add_admin_roles.sql');

  it('enables RLS and limits role and audit log table access', () => {
    expect(sql).toMatch(/alter table public\.user_roles enable row level security/);
    expect(sql).toMatch(/revoke all on public\.user_roles from public, anon, authenticated/);
    expect(sql).toMatch(/grant select on public\.user_roles to authenticated/);
    expect(sql).toMatch(/alter table public\.admin_audit_log enable row level security/);
    expect(sql).toMatch(/revoke all on public\.admin_audit_log from public, anon, authenticated/);
    expect(sql).toMatch(/grant select, insert on public\.admin_audit_log to service_role/);
    expect(sql).toMatch(/revoke update, delete, truncate on public\.admin_audit_log from service_role/);
  });

  it('scopes role reads to self/admin and audit reads to admins', () => {
    expect(sql).toMatch(/create policy "user_roles_select_own_or_admin"[\s\S]*?using \(user_id = \(select auth\.uid\(\)\) or \(select public\.is_admin\(\)\)\)/);
    expect(sql).toMatch(/create policy "admin_audit_log_select_admin"[\s\S]*?using \(\(select public\.is_admin\(\)\)\)/);
  });

  it('blocks audit row edits/deletes/truncates, including privileged-role attempts', () => {
    expect(sql).toMatch(/before update or delete on public\.admin_audit_log[\s\S]*?execute function public\.prevent_admin_audit_log_change\(\)/);
    expect(sql).toMatch(/before truncate on public\.admin_audit_log[\s\S]*?execute function public\.prevent_admin_audit_log_change\(\)/);
    expect(sql).toMatch(/raise exception 'admin_audit_log is append-only'/);
  });
});

describe('admin console stays separate from the user app', () => {
  it('is not part of the user navigation or app shell', () => {
    expect(read('lib', 'navigation', 'model.ts')).not.toMatch(/admin/i);
    expect(read('src', 'components', 'responsive-app-shell.tsx')).not.toMatch(/\/admin/);
  });

  it('the Settings shortcut is web-only and shown only for the server-reported admin role', () => {
    const entry = read('src', 'components', 'admin', 'admin-entry.tsx');
    expect(entry).toMatch(/if \(Platform\.OS !== 'web' \|\| !userId\) return;/);
    expect(entry).toMatch(/result\.data === 'admin'/);
    expect(entry).toMatch(/if \(Platform\.OS !== 'web' \|\| !userId \|\| adminFor !== userId\) return null;/);
  });

  it('the user management screens are view-only', () => {
    const users = adminFiles.filter((file) => /users/.test(file)).map((file) => fs.readFileSync(file, 'utf8')).join('\n');
    expect(users).not.toMatch(/\b(deleteUser|banUser|deactivate\w*|suspendUser|updateUser\w*|resetPassword|auth\.admin)\b|\.(delete|update|insert|upsert)\(/);
  });
});

describe('responsive admin components', () => {
  it('switches between sidebar and compact layouts by width', () => {
    const shell = read('src', 'components', 'admin', 'admin-shell.tsx');
    expect(shell).toMatch(/const mode = adminLayoutMode\(width\);/);
    expect(shell).toMatch(/if \(mode === 'sidebar'\)/);
    expect(shell).toMatch(/horizontal showsHorizontalScrollIndicator=\{false\} accessibilityRole="tablist"/);
  });

  it('tables collapse to stacked rows and charts offer a table view', () => {
    const ui = read('src', 'components', 'admin', 'admin-ui.tsx');
    expect(ui).toMatch(/const wide = width >= 900;/);
    expect(ui).toMatch(/<SeriesTable points=\{points\}/);
    expect(ui).toMatch(/onHoverIn=\{\(\) => setSelected\(index\)\}/);
  });
});

describe('20261213000200 admin analytics migration', () => {
  const sql = read('supabase', 'migrations', '20261213000200_add_admin_analytics.sql');
  const functions = [...sql.matchAll(/create or replace function public\.(admin_(?:get|list)_\w+)\(([\s\S]*?)\$\$;/g)];

  it('defines the eight admin APIs', () => {
    expect(functions.map((match) => match[1]).sort()).toEqual([
      'admin_get_document_analytics', 'admin_get_ocr_analytics', 'admin_get_overview', 'admin_get_system_activity',
      'admin_get_user', 'admin_get_warranty_analytics', 'admin_list_audit_log', 'admin_list_users',
    ]);
  });

  it('every admin API is security definer, pins search_path and asserts admin before anything else', () => {
    for (const [, name, body] of functions) {
      expect({ name, definer: /security definer/.test(body), path: /set search_path = ''/.test(body) }).toEqual({ name, definer: true, path: true });
      const begin = body.indexOf('begin');
      const firstStatement = body.slice(begin + 'begin'.length).trim().split(';')[0];
      expect({ name, firstStatement }).toEqual({ name, firstStatement: 'perform public.assert_admin()' });
    }
  });

  it('assert_admin uses the existing is_admin() and rejects missing sessions', () => {
    expect(sql).toMatch(/if \(select auth\.uid\(\)\) is null or not public\.is_admin\(\) then\s+raise exception 'Administrator access required' using errcode = '42501';/);
  });

  it('grants admin APIs to signed-in users only and keeps helpers private', () => {
    for (const [, name] of functions) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`));
    }
    for (const helper of ['assert_admin', 'admin_like_pattern', 'admin_warranty_state', 'admin_account_status']) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${helper}\\([^)]*\\) from public, anon, authenticated;`));
      expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${helper}\\(`));
    }
    expect(sql).not.toMatch(/to anon\b/);
  });

  it('never selects document contents, file paths, tokens or credentials', () => {
    const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    expect(code).not.toMatch(/extracted_text|ai_extraction_data|storage_path|product_image_path|device_token\b|encrypted_password|phone|raw_user_meta_data|confirmation_token|recovery_token|\.title\b|product_name|invoice_number|total_amount/);
  });

  it('audits user views and searches without storing the search text', () => {
    expect(sql).toMatch(/'admin_search_users', 'searched', jsonb_build_object\('query_length', length\(v_search\)\)/);
    expect(sql).toMatch(/'admin_view_user', case when v_result is null then 'not_found' else 'viewed' end/);
    expect(sql).not.toMatch(/'query', v_search/);
  });

  it('only widens the audit log checks and leaves its append-only protection alone', () => {
    expect(sql).toMatch(/check \(action in \('admin_bootstrap', 'admin_view_user', 'admin_search_users'\)\)/);
    expect(sql).toMatch(/check \(outcome in \('granted', 'already_admin', 'missing_user', 'email_unconfirmed', 'invalid_email', 'viewed', 'not_found', 'searched'\)\)/);
    expect(sql).not.toMatch(/admin_audit_log_append_only|prevent_admin_audit_log_change|grant (insert|update|delete)[^;]*admin_audit_log/);
  });

  it('caps page sizes and escapes LIKE wildcards in searches', () => {
    expect(sql).toMatch(/least\(greatest\(coalesce\(p_limit, 25\), 1\), 100\)/);
    expect(sql).toMatch(/least\(greatest\(coalesce\(p_limit, 50\), 1\), 200\)/);
    expect(sql).toMatch(/replace\(replace\(replace\(left\(btrim\(coalesce\(p_text, ''\)\), 100\), '\\', '\\\\'\), '%', '\\%'\), '_', '\\_'\)/);
  });
});
