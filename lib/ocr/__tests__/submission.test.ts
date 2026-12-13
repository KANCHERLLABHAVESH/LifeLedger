import { describe, expect, it } from '@jest/globals';
import { decideOcrSubmission, MAX_OCR_TEXT_LENGTH, normalizeOcrText, validateOcrSubmission } from '../submission';
import { rowsFromPositionedLines } from '../layout';

const id = '8a6e0804-2bd0-4672-b79d-d97027f9071a';

describe('normalizeOcrText', () => {
  it('unifies newlines, strips control characters and trailing spaces', () => {
    expect(normalizeOcrText('A  \r\nB\u0000\u0007\rC\t')).toBe('A\nB\nC');
  });
  it('limits runs of blank lines', () => {
    expect(normalizeOcrText('A\n\n\n\n\n\nB')).toBe('A\n\n\nB');
  });
  it('returns null when nothing readable remains', () => {
    expect(normalizeOcrText(' \n -- \t')).toBeNull();
    expect(normalizeOcrText(42)).toBeNull();
  });
});

describe('validateOcrSubmission', () => {
  it('accepts a document ID and readable text', () => {
    expect(validateOcrSubmission({ documentId: id, text: 'Total ₹ 10.00 ' })).toEqual({ ok: true, value: { documentId: id, text: 'Total ₹ 10.00' } });
  });
  it('rejects malformed requests', () => {
    expect(validateOcrSubmission(null)).toMatchObject({ ok: false, status: 400 });
    expect(validateOcrSubmission([])).toMatchObject({ ok: false, status: 400 });
    expect(validateOcrSubmission({ documentId: 'doc-1', text: 'x' })).toMatchObject({ ok: false, status: 400 });
    expect(validateOcrSubmission({ documentId: id })).toMatchObject({ ok: false, status: 400 });
  });
  it('rejects empty and oversized text', () => {
    expect(validateOcrSubmission({ documentId: id, text: '   ' })).toMatchObject({ ok: false, status: 422 });
    expect(validateOcrSubmission({ documentId: id, text: 'a'.repeat(MAX_OCR_TEXT_LENGTH + 1) })).toMatchObject({ ok: false, status: 413 });
    expect(validateOcrSubmission({ documentId: id, text: 'a'.repeat(MAX_OCR_TEXT_LENGTH * 2 + 1) })).toMatchObject({ ok: false, status: 413 });
  });
});

describe('decideOcrSubmission', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  it('never overwrites completed text', () => expect(decideOcrSubmission('complete', null, now)).toBe('already-complete'));
  it('accepts pending, failed and not-requested documents', () => {
    for (const status of ['pending', 'failed', 'not_requested']) expect(decideOcrSubmission(status, null, now)).toBe('accept');
  });
  it('waits for a fresh legacy processing claim and takes over a stale one', () => {
    expect(decideOcrSubmission('processing', '2026-12-13T09:58:00Z', now)).toBe('busy');
    expect(decideOcrSubmission('processing', '2026-12-13T09:50:00Z', now)).toBe('accept-stale');
    expect(decideOcrSubmission('processing', null, now)).toBe('accept-stale');
  });
  it('rejects unknown states', () => expect(decideOcrSubmission('archived', null, now)).toBe('conflict'));
});

describe('rowsFromPositionedLines', () => {
  it('rejoins a label and its amount recognised in separate column blocks', () => {
    const text = rowsFromPositionedLines([
      { text: 'Grand Total', frame: { top: 500, left: 20, width: 120, height: 20 } },
      { text: 'Invoice No: A-1', frame: { top: 100, left: 20, width: 160, height: 20 } },
      { text: '₹ 55,000.00', frame: { top: 503, left: 400, width: 100, height: 20 } },
    ]);
    expect(text).toBe('Invoice No: A-1\nGrand Total ₹ 55,000.00');
  });
  it('keeps the recogniser order when there is no geometry', () => {
    expect(rowsFromPositionedLines([{ text: 'B' }, { text: ' A ' }])).toBe('B\nA');
  });
});
