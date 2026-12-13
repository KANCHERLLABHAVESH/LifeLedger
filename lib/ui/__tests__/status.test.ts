import { describe, expect, it } from '@jest/globals';

import { daysRemainingLabel, documentTypeMeta, extractionStatusMeta, fileKindLabel, greetingFor, ocrStatusMeta, warrantyStatusMeta } from '../status';
import { withAlpha, pagePadding } from '../tokens';

describe('status display metadata', () => {
  it('labels every document type and falls back to Other', () => {
    expect(documentTypeMeta('invoice').label).toBe('Invoice');
    expect(documentTypeMeta('warranty').plural).toBe('Warranty cards');
    expect(documentTypeMeta('unexpected').label).toBe('Other');
    expect(documentTypeMeta(null).label).toBe('Other');
  });

  it('labels file kinds', () => {
    expect(fileKindLabel('application/pdf')).toBe('PDF');
    expect(fileKindLabel('image/jpeg')).toBe('Image');
    expect(fileKindLabel(null)).toBe('File');
  });

  it('maps OCR and extraction states to tones', () => {
    expect(ocrStatusMeta('failed').tone).toBe('danger');
    expect(ocrStatusMeta('complete').tone).toBe('success');
    expect(ocrStatusMeta('not_requested').label).toBe('No text yet');
    expect(extractionStatusMeta('review').tone).toBe('warning');
    expect(extractionStatusMeta('confirmed').label).toBe('Invoice data saved');
    expect(extractionStatusMeta('not_requested').label).toBe('Extraction pending');
  });

  it('maps warranty states', () => {
    expect(warrantyStatusMeta('expiring_soon')).toMatchObject({ label: 'Expiring soon', tone: 'warning' });
    expect(warrantyStatusMeta('expired').tone).toBe('danger');
    expect(warrantyStatusMeta('unknown').label).toBe('Expiry unknown');
  });

  it('words remaining days', () => {
    expect(daysRemainingLabel(null)).toBe('No expiry date');
    expect(daysRemainingLabel(0)).toBe('Expires today');
    expect(daysRemainingLabel(1)).toBe('1 day left');
    expect(daysRemainingLabel(12)).toBe('12 days left');
    expect(daysRemainingLabel(-1)).toBe('1 day overdue');
    expect(daysRemainingLabel(-3)).toBe('3 days overdue');
  });

  it('greets by time of day', () => {
    expect(greetingFor(8)).toBe('Good morning');
    expect(greetingFor(13)).toBe('Good afternoon');
    expect(greetingFor(20)).toBe('Good evening');
    expect(greetingFor(2)).toBe('Good evening');
  });
});

describe('layout tokens', () => {
  it('adds alpha to hex colours and rejects other input', () => {
    expect(withAlpha('#112233', 0.5)).toBe('#11223380');
    expect(withAlpha('not-a-colour', 1)).toBe('#000000ff');
  });
  it('scales page padding with width', () => {
    expect(pagePadding(360)).toBe(16);
    expect(pagePadding(800)).toBe(24);
    expect(pagePadding(1400)).toBe(32);
  });
});
