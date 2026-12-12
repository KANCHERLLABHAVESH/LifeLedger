import { describe, expect, it } from '@jest/globals';
import { canStartOcr, matchesOcrSignature, MAX_OCR_BYTES, OCR_MIME_TYPES, ocrStatusLabel, validateOcrRequest } from '../validation';

describe('OCR validation and states', () => {
  it.each(OCR_MIME_TYPES)('accepts supported MIME type %s for an owner path', fileType => {
    expect(validateOcrRequest({ userId: 'user-a', storagePath: 'user-a/file', fileType })).toEqual({ valid: true });
  });
  it('rejects another user path and unsupported HEIC files', () => {
    expect(validateOcrRequest({ userId: 'user-b', storagePath: 'user-a/file', fileType: 'image/jpeg' }).valid).toBe(false);
    expect(validateOcrRequest({ userId: 'user-a', storagePath: 'user-a/file', fileType: 'image/heic' }).valid).toBe(false);
  });
  it('enforces empty and 20 MiB size boundaries', () => {
    expect(validateOcrRequest({ userId: 'a', storagePath: 'a/x', fileType: 'image/png', byteLength: 0 }).valid).toBe(false);
    expect(validateOcrRequest({ userId: 'a', storagePath: 'a/x', fileType: 'image/png', byteLength: MAX_OCR_BYTES }).valid).toBe(true);
    expect(validateOcrRequest({ userId: 'a', storagePath: 'a/x', fileType: 'image/png', byteLength: MAX_OCR_BYTES + 1 }).valid).toBe(false);
  });
  it.each([
    ['image/jpeg', [0xff, 0xd8, 0xff]], ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['image/webp', [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]], ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ] as const)('recognizes the %s file signature', (type, header) => expect(matchesOcrSignature(new Uint8Array(header), type)).toBe(true));
  it('rejects mismatched content and exposes retry only for retryable states', () => {
    expect(matchesOcrSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'image/jpeg')).toBe(false);
    expect(canStartOcr('pending')).toBe(true); expect(canStartOcr('failed')).toBe(true); expect(canStartOcr('not_requested')).toBe(true);
    expect(canStartOcr('processing', '2025-01-01T00:00:00.000Z', Date.parse('2025-01-01T00:01:00.000Z'))).toBe(false);
    expect(canStartOcr('processing', null, Date.parse('2025-01-01T00:01:00.000Z'))).toBe(true);
    expect(canStartOcr('complete')).toBe(false);
    expect(ocrStatusLabel('complete')).toBe('Completed');
  });
});
