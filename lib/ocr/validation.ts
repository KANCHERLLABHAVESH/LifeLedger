export const MAX_OCR_BYTES = 20 * 1024 * 1024;
export const OCR_STALE_AFTER_MS = 5 * 60 * 1000;
export const OCR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export type OcrMimeType = (typeof OCR_MIME_TYPES)[number];
export type OcrRequestMetadata = { userId: string; storagePath: string; fileType: string; byteLength?: number };
export type OcrValidation = { valid: true } | { valid: false; error: string };

export function validateOcrRequest(input: OcrRequestMetadata): OcrValidation {
  if (!input.userId || !input.storagePath.startsWith(`${input.userId}/`)) return { valid: false, error: 'This document does not belong to the signed-in user.' };
  if (!(OCR_MIME_TYPES as readonly string[]).includes(input.fileType)) return { valid: false, error: 'OCR supports JPEG, PNG, WebP, and PDF documents.' };
  if (input.byteLength !== undefined && (!Number.isFinite(input.byteLength) || input.byteLength <= 0 || input.byteLength > MAX_OCR_BYTES)) return { valid: false, error: 'OCR files must contain data and be no larger than 20 MiB.' };
  return { valid: true };
}

export function matchesOcrSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mimeType === 'image/webp') return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (mimeType === 'application/pdf') return bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
  return false;
}

export type OcrStatus = 'pending' | 'processing' | 'complete' | 'failed' | 'not_requested';
export function canStartOcr(status: OcrStatus, startedAt: string | null = null, now = Date.now()): boolean {
  if (status === 'pending' || status === 'failed' || status === 'not_requested') return true;
  if (status !== 'processing') return false;
  const started = startedAt ? Date.parse(startedAt) : Number.NaN;
  return !Number.isFinite(started) || now - started >= OCR_STALE_AFTER_MS;
}
export function ocrStatusLabel(status: OcrStatus): string {
  if (status === 'complete') return 'Completed';
  if (status === 'not_requested') return 'Not requested';
  return status[0].toUpperCase() + status.slice(1);
}
