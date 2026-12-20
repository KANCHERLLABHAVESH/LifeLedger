import { describe, expect, it } from '@jest/globals';

declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;

 
const fs = require('fs') as { readFileSync: (p: string, e: string) => string; readdirSync: (p: string) => string[] };
 
const path = require('path') as { join: (...p: string[]) => string };

const dir = path.join(__dirname, '..', '..', '..', 'supabase', 'migrations');
const files = fs.readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
const find = (prefix: string) => {
  const name = files.find((file) => file.startsWith(prefix));
  if (!name) throw new Error(`missing migration ${prefix}`);
  return read(name);
};

describe('migration set', () => {
  it('has thirteen uniquely versioned migrations in order', () => {
    expect(files).toHaveLength(13);
    const versions = files.map((name) => name.split('_')[0]);
    expect(new Set(versions).size).toBe(versions.length);
    expect([...versions].sort()).toEqual(versions);
    expect(versions[versions.length - 1]).toBe('20261220000100');
  });

  it('contains no destructive statements', () => {
    for (const name of files) {
      const sql = read(name).toLowerCase();
      expect({ name, hit: sql.match(/\b(drop\s+table|drop\s+schema|drop\s+column|truncate\s+(table\s+)?public\.)/)?.[0] ?? null }).toEqual({ name, hit: null });
    }
  });

  it('enables row level security on every table it creates', () => {
    for (const name of files) {
      const sql = read(name);
      for (const match of sql.matchAll(/create table (?:if not exists )?(public\.\w+)/g)) {
        expect({ name, table: match[1], rls: sql.includes(`alter table ${match[1]} enable row level security`) }).toEqual({ name, table: match[1], rls: true });
      }
    }
  });
});

describe('20261212000600 notification delivery (upgrade safety)', () => {
  const sql = find('20261212000600');

  it('replaces the legacy status check by definition, not only by name', () => {
    const block = sql.slice(sql.indexOf("where conrelid = 'public.notification_logs'::regclass"), sql.indexOf('end $$;', sql.indexOf("where conrelid = 'public.notification_logs'::regclass")));
    expect(block).toMatch(/contype = 'c'/);
    expect(block).toMatch(/pg_get_constraintdef\(oid\) ~ '\\mstatus\\M'/);
    expect(block).toMatch(/alter table public\.notification_logs drop constraint %I/);
    // The DO block must run before the new constraint is added.
    expect(sql.indexOf("pg_get_constraintdef(oid) ~ '\\mstatus\\M'")).toBeLessThan(sql.indexOf('add constraint notification_logs_status_check'));
  });

  it('accepts processing and keeps the original four states', () => {
    expect(sql).toMatch(/add constraint notification_logs_status_check check \(status in \('scheduled', 'processing', 'sent', 'failed', 'cancelled'\)\)/);
  });

  it('allows expiry day (0) and caps reminders and follow-up at 365 days', () => {
    expect(sql).toMatch(/0 <= all\(reminder_days\) and 365 >= all\(reminder_days\)/);
    expect(sql).toMatch(/cardinality\(reminder_days\) between 1 and 10/);
    expect(sql).toMatch(/expired_follow_up_days is null or expired_follow_up_days between 1 and 365/);
    expect(sql).toMatch(/alter column reminder_days set default array\[30, 15, 7, 1, 0\]::integer\[\]/);
  });
});

describe('20261212000900 profile settings (upgrade safety)', () => {
  const sql = find('20261212000900');

  it('does not add a validated full_name length CHECK that existing OAuth names could violate', () => {
    expect(sql).not.toMatch(/add constraint profiles_full_name_length/);
    expect(sql).not.toMatch(/add constraint profiles_avatar_url_safe/);
  });

  it('enforces name and avatar rules only when those fields are written', () => {
    expect(sql).toMatch(/create trigger profiles_validate_fields\s+before insert or update of full_name, avatar_url on public\.profiles/);
    expect(sql).toMatch(/new\.full_name is distinct from old\.full_name/);
    expect(sql).toMatch(/new\.avatar_url is distinct from old\.avatar_url/);
    expect(sql).toMatch(/length\(new\.full_name\) > 100/);
  });

  it('clamps sign-up metadata so account creation cannot fail on these rules', () => {
    expect(sql).toMatch(/create or replace function public\.handle_new_user\(\)/);
    expect(sql).toMatch(/left\(btrim\(coalesce\(new\.raw_user_meta_data ->> 'full_name', new\.raw_user_meta_data ->> 'name', ''\)\), 100\)/);
    expect(sql).toMatch(/insert into public\.notification_preferences \(user_id\) values \(new\.id\);/);
    expect(sql).toMatch(/revoke execute on function public\.handle_new_user\(\) from public, anon, authenticated;/);
  });

  it('keeps client writes limited to the editable profile columns', () => {
    expect(sql).toMatch(/revoke insert, update, delete on public\.profiles from anon, authenticated;/);
    expect(sql).toMatch(/grant update \(full_name, avatar_url, preferred_currency, date_format\) on public\.profiles to authenticated;/);
  });
});

describe('20261213000100 push delivery tracking (upgrade safety)', () => {
  const sql = find('20261213000100');

  it('only adds defaulted or nullable columns, so existing rows stay valid', () => {
    expect(sql).toMatch(/add column if not exists delivered_device_ids uuid\[\] not null default '\{\}'::uuid\[\]/);
    expect(sql).toMatch(/add column if not exists push_retry_device_ids uuid\[\] not null default '\{\}'::uuid\[\]/);
    expect(sql).toMatch(/add column if not exists push_attempts integer not null default 0/);
    expect(sql).toMatch(/add column if not exists push_retry_at timestamptz;/);
    expect(sql.toLowerCase()).not.toMatch(/\b(update|delete from|insert into)\s+public\./);
  });

  it('grants nothing to clients; only the service role writes delivery tracking', () => {
    expect(sql.toLowerCase()).not.toMatch(/\bgrant\b/);
    expect(sql.toLowerCase()).not.toMatch(/\bpolicy\b/);
  });
});

describe('20261220000100 live admin session (signed-out tokens lose admin access)', () => {
  const sql = find('20261220000100');

  it('requires the token session to still exist for the same user and be within not_after', () => {
    expect(sql).toMatch(/from auth\.sessions s/);
    expect(sql).toMatch(/s\.id = nullif\(\(select auth\.jwt\(\)\) ->> 'session_id', ''\)::uuid/);
    expect(sql).toMatch(/s\.user_id = \(select auth\.uid\(\)\)/);
    expect(sql).toMatch(/s\.not_after is null or s\.not_after > now\(\)/);
  });

  it('still requires the admin role row', () => {
    expect(sql).toMatch(/from public\.user_roles\s+where user_id = \(select auth\.uid\(\)\) and role = 'admin'/);
  });

  it('keeps is_admin security definer with an empty search_path and no anon execute', () => {
    expect(sql).toMatch(/security definer\s+set search_path = ''/);
    expect(sql).toMatch(/revoke all on function public\.is_admin\(\) from public, anon;/);
  });

  it('documents the read-only pre-deploy privilege check', () => {
    expect(sql).toContain("has_table_privilege('postgres', 'auth.sessions', 'select')");
  });
});
