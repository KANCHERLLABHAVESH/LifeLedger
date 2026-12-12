import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../client', () => ({ supabaseConfigError: null, supabase: {} }));

import { matchesDocumentSignature, validateDocumentFile } from '../documents';

function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

describe('document file signature checks', () => {
  it.each([
    ['image/jpeg', bytes(0xff, 0xd8, 0xff, 0xdb)],
    ['image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
    ['image/webp', bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)],
    ['application/pdf', bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31)],
    ['image/heic', bytes(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31, 0, 0, 0, 0, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0)],
  ])('accepts a valid %s signature', (mimeType, content) => {
    expect(matchesDocumentSignature(content, mimeType)).toBe(true);
    expect(validateDocumentFile(content, mimeType).error).toBeNull();
  });

  it('rejects a supported MIME type when the bytes belong to another format', () => {
    const result = validateDocumentFile(bytes(0x25, 0x50, 0x44, 0x46, 0x2d), 'image/jpeg');
    expect(result.error).toMatch(/contents do not match/i);
  });

  it('rejects ambiguous generic ISO-BMFF brands as HEIC', () => {
    const mif1 = bytes(0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31, 0, 0, 0, 0);
    expect(matchesDocumentSignature(mif1, 'image/heic')).toBe(false);
  });

  it('enforces the existing 20 MiB limit after checking the declared format', () => {
    const content = new Uint8Array(20 * 1024 * 1024 + 1);
    content.set([0xff, 0xd8, 0xff]);
    expect(validateDocumentFile(content.buffer, 'image/jpeg').error).toMatch(/20 MB/i);
  });
});
