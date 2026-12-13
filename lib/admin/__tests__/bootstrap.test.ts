import { describe, expect, it, jest } from '@jest/globals';

import {
  ADMIN_BOOTSTRAP_ENV, ADMIN_BOOTSTRAP_SECRET_HEADER, constantTimeEquals, handleAdminBootstrap, interpretBootstrapResult,
  loadAdminBootstrapConfig, normalizeAdminEmail, type BootstrapDependencies,
} from '../bootstrap';

// Test-only values. Not real accounts or secrets.
const SECRET = 'test-only-bootstrap-secret-0123456789abcdef';
const ADMIN_EMAIL = 'owner@example.test';

declare const __dirname: string;

type FakeUser = { id: string; email: string; confirmed: boolean };

/** In-memory model of public.bootstrap_admin(): same outcomes, serialised like the advisory lock. */
function fakeDatabase(users: FakeUser[]) {
  const roles = new Map<string, 'admin' | 'user'>();
  const audit: { outcome: string; target: string | null }[] = [];
  const createdUsers: string[] = [];
  let queue = Promise.resolve();
  const call = jest.fn(async (email: string) => {
    const run = queue.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      const normalized = normalizeAdminEmail(email);
      let outcome: string;
      let target: string | null = null;
      if (!normalized) outcome = 'invalid_email';
      else {
        const match = users.filter((user) => user.email.toLowerCase() === normalized);
        if (match.length !== 1) outcome = 'missing_user';
        else if (!match[0].confirmed) { outcome = 'email_unconfirmed'; target = match[0].id; }
        else if (roles.get(match[0].id) === 'admin') { outcome = 'already_admin'; target = match[0].id; }
        else { roles.set(match[0].id, 'admin'); outcome = 'granted'; target = match[0].id; }
      }
      audit.push({ outcome, target });
      return { data: { status: outcome }, error: null };
    });
    queue = run.then(() => undefined);
    return run;
  });
  return { roles, audit, createdUsers, call };
}

function env(values: Record<string, string | undefined>) {
  return (name: string) => values[name];
}

const enabledEnv = (overrides: Record<string, string | undefined> = {}) => env({
  [ADMIN_BOOTSTRAP_ENV.enabled]: 'true', [ADMIN_BOOTSTRAP_ENV.secret]: SECRET, [ADMIN_BOOTSTRAP_ENV.email]: ADMIN_EMAIL, ...overrides,
});

const request = (secret: string | null = SECRET, method = 'POST') => ({
  method, header: (name: string) => (name === ADMIN_BOOTSTRAP_SECRET_HEADER ? secret : null),
});

function deps(read: BootstrapDependencies['read'], db = fakeDatabase([{ id: 'u1', email: 'Owner@Example.test', confirmed: true }])) {
  const logs: string[] = [];
  const value: BootstrapDependencies = { read, callBootstrap: db.call, log: (event: string) => { logs.push(event); } };
  return { db, logs, value };
}

describe('normalizeAdminEmail', () => {
  it('trims and lower-cases valid addresses', () => {
    expect(normalizeAdminEmail('  Owner@Example.TEST ')).toBe('owner@example.test');
  });
  it.each([undefined, null, 42, '', '   ', 'no-at-sign', 'a@b', 'a@@b.test', 'a b@c.test', 'x@y.test\' or 1=1 --', `${'a'.repeat(320)}@x.test`, 'one@x.test,two@x.test'])(
    'rejects %p', (value) => expect(normalizeAdminEmail(value)).toBeNull());
});

describe('loadAdminBootstrapConfig', () => {
  it('is disabled unless the flag is exactly "true"', () => {
    for (const flag of [undefined, '', 'false', '1', 'TRUE', 'yes']) {
      expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.enabled]: flag }))).toEqual({ ok: false, reason: 'disabled' });
    }
  });
  it('reports missing configuration', () => {
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.secret]: undefined }))).toEqual({ ok: false, reason: 'missing_secret' });
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.secret]: 'short' }))).toEqual({ ok: false, reason: 'weak_secret' });
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: undefined }))).toEqual({ ok: false, reason: 'missing_email' });
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: '   ' }))).toEqual({ ok: false, reason: 'missing_email' });
  });
  it('rejects an invalid email', () => {
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: 'not-an-email' }))).toEqual({ ok: false, reason: 'invalid_email' });
  });
  it('returns normalised config', () => {
    expect(loadAdminBootstrapConfig(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: ' OWNER@example.test ' })))
      .toEqual({ ok: true, config: { adminEmail: ADMIN_EMAIL, secret: SECRET } });
  });
});

describe('constantTimeEquals / interpretBootstrapResult', () => {
  it('compares exactly', () => {
    expect(constantTimeEquals(SECRET, SECRET)).toBe(true);
    expect(constantTimeEquals(SECRET, `${SECRET}x`)).toBe(false);
    expect(constantTimeEquals(SECRET, SECRET.slice(0, -1))).toBe(false);
    expect(constantTimeEquals('', SECRET)).toBe(false);
    expect(constantTimeEquals(SECRET.toUpperCase(), SECRET)).toBe(false);
  });
  it('accepts only known outcomes', () => {
    expect(interpretBootstrapResult({ status: 'granted' })).toBe('granted');
    for (const bad of [null, 'granted', [], { status: 'admin' }, { status: 1 }, {}]) expect(interpretBootstrapResult(bad)).toBeNull();
  });
});

describe('handleAdminBootstrap', () => {
  it('missing configuration: answers 404 when disabled and never touches the database', async () => {
    const t = deps(env({}));
    expect(await handleAdminBootstrap(request(), t.value)).toEqual({ status: 404, body: { error: 'Not found.' } });
    expect(t.db.call).not.toHaveBeenCalled();
  });

  it('missing secret or email: fails safely without a database call', async () => {
    const noSecret = deps(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.secret]: undefined }));
    expect((await handleAdminBootstrap(request(), noSecret.value)).status).toBe(503);
    const noEmail = deps(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: undefined }));
    expect(await handleAdminBootstrap(request(), noEmail.value)).toEqual({ status: 500, body: { error: 'The admin email is not configured.' } });
    expect(noSecret.db.call).not.toHaveBeenCalled();
    expect(noEmail.db.call).not.toHaveBeenCalled();
  });

  it('invalid email: rejected before the database is called', async () => {
    const t = deps(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: 'owner(at)example.test' }));
    expect(await handleAdminBootstrap(request(), t.value)).toEqual({ status: 500, body: { error: 'The configured admin email is invalid.' } });
    expect(t.db.call).not.toHaveBeenCalled();
  });

  it('user not registered: returns must-register-first and creates nobody', async () => {
    const t = deps(enabledEnv(), fakeDatabase([{ id: 'x', email: 'someone-else@example.test', confirmed: true }]));
    const result = await handleAdminBootstrap(request(), t.value);
    expect(result.status).toBe(409);
    expect(result.body.status).toBe('missing_user');
    expect(result.body.message).toMatch(/must sign up first/);
    expect(t.db.roles.size).toBe(0);
    expect(t.db.createdUsers).toEqual([]);
  });

  it('unconfirmed user is not promoted', async () => {
    const t = deps(enabledEnv(), fakeDatabase([{ id: 'u1', email: ADMIN_EMAIL, confirmed: false }]));
    expect((await handleAdminBootstrap(request(), t.value)).body.status).toBe('email_unconfirmed');
    expect(t.db.roles.size).toBe(0);
  });

  it('existing user: grants admin once, using the normalised configured email', async () => {
    const t = deps(enabledEnv({ [ADMIN_BOOTSTRAP_ENV.email]: '  OWNER@example.test' }));
    const result = await handleAdminBootstrap(request(), t.value);
    expect(result).toEqual({ status: 200, body: { status: 'granted', message: 'Admin role granted to the configured account.' } });
    expect(t.db.call).toHaveBeenCalledWith(ADMIN_EMAIL);
    expect([...t.db.roles]).toEqual([['u1', 'admin']]);
  });

  it('existing admin and repeated runs: no duplicates, already_admin each time', async () => {
    const t = deps(enabledEnv());
    const outcomes = [];
    for (let run = 0; run < 4; run += 1) outcomes.push((await handleAdminBootstrap(request(), t.value)).body.status);
    expect(outcomes).toEqual(['granted', 'already_admin', 'already_admin', 'already_admin']);
    expect(t.db.roles.size).toBe(1);
    expect(t.db.audit).toHaveLength(4);
  });

  it('concurrent duplicate runs: exactly one grant', async () => {
    const t = deps(enabledEnv());
    const results = await Promise.all(Array.from({ length: 10 }, () => handleAdminBootstrap(request(), t.value)));
    const statuses = results.map((result) => result.body.status);
    expect(statuses.filter((status) => status === 'granted')).toHaveLength(1);
    expect(statuses.filter((status) => status === 'already_admin')).toHaveLength(9);
    expect(t.db.roles.size).toBe(1);
  });

  it('unauthorized callers (normal users, clients without the secret) are rejected before any database call', async () => {
    const t = deps(enabledEnv());
    for (const presented of [null, '', 'wrong', SECRET.slice(0, -1), `${SECRET} `, 'Bearer user-session-token']) {
      expect(await handleAdminBootstrap(request(presented), t.value)).toEqual({ status: 401, body: { error: 'Unauthorized.' } });
    }
    expect(t.db.call).not.toHaveBeenCalled();
  });

  it('client-supplied email cannot redirect the grant (request body is never read)', async () => {
    const t = deps(enabledEnv(), fakeDatabase([
      { id: 'u1', email: ADMIN_EMAIL, confirmed: true }, { id: 'attacker', email: 'attacker@example.test', confirmed: true },
    ]));
    const hostile = { ...request(), body: JSON.stringify({ email: 'attacker@example.test' }) };
    await handleAdminBootstrap(hostile, t.value);
    expect(t.db.call).toHaveBeenCalledWith(ADMIN_EMAIL);
    expect(t.db.roles.has('attacker')).toBe(false);
  });

  it('rejects non-POST methods without a database call', async () => {
    const t = deps(enabledEnv());
    for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) expect((await handleAdminBootstrap(request(SECRET, method), t.value)).status).toBe(405);
    expect(t.db.call).not.toHaveBeenCalled();
  });

  it('database errors and malformed results fail safely without leaking details', async () => {
    const failing = deps(enabledEnv());
    failing.value.callBootstrap = async () => ({ data: null, error: { message: 'permission denied for function bootstrap_admin; secret=abc' } });
    const failed = await handleAdminBootstrap(request(), failing.value);
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed)).not.toMatch(/permission|secret=|bootstrap_admin/);

    const throwing = deps(enabledEnv());
    throwing.value.callBootstrap = async () => { throw new Error('network down'); };
    expect((await handleAdminBootstrap(request(), throwing.value)).status).toBe(500);

    const weird = deps(enabledEnv());
    weird.value.callBootstrap = async () => ({ data: { status: 'superuser' }, error: null });
    expect((await handleAdminBootstrap(request(), weird.value)).status).toBe(500);
  });

  it('never puts the email or secret in responses or logs', async () => {
    const t = deps(enabledEnv());
    const responses = [
      await handleAdminBootstrap(request(), t.value),
      await handleAdminBootstrap(request('wrong'), t.value),
      await handleAdminBootstrap(request(), deps(enabledEnv(), fakeDatabase([])).value),
    ];
    const text = JSON.stringify(responses) + t.logs.join('\n');
    expect(text).not.toContain(ADMIN_EMAIL);
    expect(text.toLowerCase()).not.toContain('owner@');
    expect(text).not.toContain(SECRET);
  });
});

describe('static guarantees', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as { readFileSync: (p: string, e: string) => string; readdirSync: (p: string, o?: unknown) => { name: string; isDirectory(): boolean }[] };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('path') as { join: (...p: string[]) => string };
  const root = path.join(__dirname, '..', '..', '..');
  const migration = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261212001000_add_admin_roles.sql'), 'utf8');

  it('bootstrap_admin is executable only by service_role', () => {
    expect(migration).toMatch(/revoke all on function public\.bootstrap_admin\(text\) from public, anon, authenticated;/);
    expect(migration).toMatch(/grant execute on function public\.bootstrap_admin\(text\) to service_role;/);
    expect(migration).not.toMatch(/grant execute on function public\.bootstrap_admin\(text\) to [^;]*authenticated/);
  });

  it('clients get no write privileges on role or audit tables', () => {
    expect(migration).toMatch(/revoke all on public\.user_roles from public, anon, authenticated;/);
    expect(migration).toMatch(/revoke all on public\.admin_audit_log from public, anon, authenticated;/);
    expect(migration).not.toMatch(/grant [^;]*(insert|update|delete)[^;]*on public\.(user_roles|admin_audit_log) to [^;]*(anon|authenticated)/i);
  });

  it('never creates users or passwords and never hardcodes an admin email', () => {
    expect(migration).not.toMatch(/insert into auth\.users|encrypted_password|crypt\(/i);
    const source = fs.readFileSync(path.join(root, 'lib', 'admin', 'bootstrap.ts'), 'utf8')
      + fs.readFileSync(path.join(root, 'supabase', 'functions', 'bootstrap-admin', 'index.ts'), 'utf8');
    expect(source).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(source).not.toMatch(/auth\.admin\.(createUser|inviteUserByEmail|updateUserById)/);
  });

  it('app code never references the bootstrap function, its secrets or the service-role key', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== '__tests__' && entry.name !== 'admin') walk(full); continue; }
        if (!/\.(ts|tsx)$/.test(entry.name)) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (/bootstrap_admin|bootstrap-admin|LIFELEDGER_ADMIN_|SERVICE_ROLE|service_role/.test(text)) offenders.push(full);
      }
    };
    walk(path.join(root, 'src'));
    walk(path.join(root, 'lib'));
    expect(offenders).toEqual([]);
  });
});
