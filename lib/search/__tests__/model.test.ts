import { describe, expect, it } from '@jest/globals';
import { containsText, isNarrowSearchLayout, normalizeSearchTerm, validateSearchInput } from '../model';

describe('unified search input model', () => {
  it('normalizes untrusted search terms without PostgREST logic delimiters', () => {
    // Every PostgREST delimiter and LIKE wildcard becomes the single-character wildcard `_`.
    expect(normalizeSearchTerm('  Café, (invoice)%_  22 ')).toBe('Café_ _invoice___ 22');
    expect(normalizeSearchTerm('a,b.c(d)e*f%g:h"i\\j')).toMatch(/^[\p{L}\p{N}_ -]+$/u);
    expect(normalizeSearchTerm(',.()')).toBe('');
  });

  it('keeps invoice, model and serial numbers with punctuation searchable', () => {
    const pattern = (term: string) => new RegExp(`^.*${normalizeSearchTerm(term).replace(/_/g, '.')}.*$`, 'i');
    expect(normalizeSearchTerm('INV/2026/01')).toBe('INV_2026_01');
    expect(pattern('INV/2026/01').test('Invoice INV/2026/01')).toBe(true);
    expect(pattern('MX-1000/B').test('MX-1000/B')).toBe(true);
    expect(pattern('Dr. Smith').test('Dr. Smith & Co')).toBe(true);
    expect(normalizeSearchTerm('fan,')).toBe('fan');
    expect(containsText(['New Northstar Coffee Receipt', null], 'northstar coffee')).toBe(true);
    expect(containsText(['Northstar Receipt'], 'northstar serial')).toBe(false);
  });

  it('validates and bounds dates, amounts, and pagination', () => {
    expect(validateSearchInput({ page: 3, pageSize: 500 }).pageSize).toBe(50);
    expect(validateSearchInput({ page: -1, pageSize: 0 })).toMatchObject({ page: 0, pageSize: 1 });
    expect(validateSearchInput({ filters: { purchaseFrom: '2026-02-30' } }).error).toMatch(/valid dates/);
    expect(validateSearchInput({ filters: { purchaseFrom: '2026-02-20', purchaseTo: '2026-02-01' } }).error).toMatch(/start on or before/);
    expect(validateSearchInput({ filters: { amountMin: '-1' } }).error).toMatch(/non-negative amount/);
    expect(validateSearchInput({ filters: { amountMin: '20', amountMax: '10' } }).error).toMatch(/Minimum amount/);
  });

  it('uses a compact layout only below the mobile breakpoint', () => {
    expect(isNarrowSearchLayout(390)).toBe(true);
    expect(isNarrowSearchLayout(520)).toBe(false);
    expect(isNarrowSearchLayout(Number.NaN)).toBe(false);
  });
});
