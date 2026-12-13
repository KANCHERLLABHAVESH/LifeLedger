import { describe, expect, it } from '@jest/globals';

import { constantTimeEquals as bootstrapEquals } from '../../admin/bootstrap';
import { constantTimeEquals, MAX_PRESENTED_SECRET_BYTES, verifySharedSecret } from '../shared-secret';

declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;

// Test-only value; not a real secret.
const SECRET = 'test-only-cron-secret-0123456789abcdefABCDEF';

describe('constantTimeEquals', () => {
  it('matches identical values of any length', () => {
    for (const value of ['a', 'ab', SECRET, 'x'.repeat(1000), 'ünïcødé-🔐-secret']) expect(constantTimeEquals(value, value)).toBe(true);
  });
  it('rejects mismatches of the same length', () => {
    expect(constantTimeEquals(SECRET, `${SECRET.slice(0, -1)}X`)).toBe(false);
    expect(constantTimeEquals(SECRET, `X${SECRET.slice(1)}`)).toBe(false);
    expect(constantTimeEquals(SECRET, SECRET.toUpperCase())).toBe(false);
  });
  it('rejects different lengths, including prefixes and suffixes', () => {
    expect(constantTimeEquals(SECRET, SECRET.slice(0, -1))).toBe(false);
    expect(constantTimeEquals(SECRET, `${SECRET}x`)).toBe(false);
    expect(constantTimeEquals(SECRET, `${SECRET}\u0000`)).toBe(false);
    expect(constantTimeEquals('', SECRET)).toBe(false);
    expect(constantTimeEquals(SECRET, '')).toBe(false);
  });
  it('compares bytes, not UTF-16 units', () => {
    expect(constantTimeEquals('é', 'é')).toBe(false);
  });
  it('agrees with the admin bootstrap comparison on every case', () => {
    const values = ['', 'a', 'b', 'ab', SECRET, SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase(), 'é', 'é'];
    for (const left of values) for (const right of values) expect(constantTimeEquals(left, right)).toBe(bootstrapEquals(left, right));
  });
  it('does not return early on a length mismatch (work scales with the longer input)', () => {
    // Structural regression guard for the Module 12 finding: no length check followed by `return false`.
     
    const fs = require('fs') as { readFileSync: (p: string, e: string) => string };
     
    const path = require('path') as { join: (...p: string[]) => string };
    const source = fs.readFileSync(path.join(__dirname, '..', 'shared-secret.ts'), 'utf8');
    const body = source.slice(source.indexOf('export function constantTimeEquals'), source.indexOf('export function verifySharedSecret'));
    expect(body).not.toMatch(/length\s*!==?\s*[^;]*\)\s*return false/);
    expect(body).toMatch(/Math\.max\(a\.length, b\.length\)/);
  });
});

describe('verifySharedSecret', () => {
  it('accepts only the exact configured secret', () => {
    expect(verifySharedSecret(SECRET, SECRET)).toBe(true);
    expect(verifySharedSecret(`${SECRET} `, SECRET)).toBe(false);
    expect(verifySharedSecret(SECRET.slice(1), SECRET)).toBe(false);
  });
  it('rejects missing or malformed presented values', () => {
    for (const presented of [null, undefined, '', 0, 123, {}, [], true]) expect(verifySharedSecret(presented, SECRET)).toBe(false);
  });
  it('rejects when no secret is configured, even if the header is also empty', () => {
    for (const expected of [null, undefined, '']) {
      expect(verifySharedSecret('', expected)).toBe(false);
      expect(verifySharedSecret(SECRET, expected)).toBe(false);
    }
  });
  it('rejects oversized headers before comparing', () => {
    const huge = 'a'.repeat(MAX_PRESENTED_SECRET_BYTES + 1);
    expect(verifySharedSecret(huge, huge)).toBe(false);
    const max = 'a'.repeat(MAX_PRESENTED_SECRET_BYTES);
    expect(verifySharedSecret(max, max)).toBe(true);
  });
});

describe('process-warranty-reminders uses the shared constant-time check', () => {
   
  const fs = require('fs') as { readFileSync: (p: string, e: string) => string };
   
  const path = require('path') as { join: (...p: string[]) => string };
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'supabase', 'functions', 'process-warranty-reminders', 'index.ts'), 'utf8');

  it('imports verifySharedSecret and checks the x-cron-secret header with it', () => {
    expect(source).toMatch(/import \{ verifySharedSecret \} from '\.\.\/\.\.\/\.\.\/lib\/security\/shared-secret\.ts';/);
    expect(source).toMatch(/verifySharedSecret\(request\.headers\.get\('x-cron-secret'\), config\.cronSecret\)/);
    expect(source).toMatch(/return json\(\{ error: 'Unauthorized\.' \}, 401\)/);
  });
  it('no longer contains its own early-return comparison', () => {
    expect(source).not.toMatch(/function constantTimeEquals/);
    expect(source).not.toMatch(/leftBytes\.length !== rightBytes\.length/);
  });
  it('never logs or returns the cron secret', () => {
    expect(source).not.toMatch(/console\.\w+\([^)]*cronSecret/);
    expect(source).not.toMatch(/json\([^)]*cronSecret/);
  });
});
