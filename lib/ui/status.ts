/**
 * Display metadata (label, tone, icon) for record states, so every screen describes a document type,
 * OCR/extraction state or warranty status the same way. Pure data: no React, safe to unit test.
 */
import type { WarrantyStatus } from '@/lib/warranties/logic';

export type Tone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export type StatusMeta = { label: string; tone: Tone; icon: string };

export const DOCUMENT_TYPES = ['invoice', 'receipt', 'warranty', 'other'] as const;
export type DocumentTypeKey = (typeof DOCUMENT_TYPES)[number];

const DOCUMENT_TYPE_META: Record<DocumentTypeKey, { label: string; plural: string; icon: string }> = {
  invoice: { label: 'Invoice', plural: 'Invoices', icon: 'receipt-outline' },
  receipt: { label: 'Receipt', plural: 'Receipts', icon: 'cart-outline' },
  warranty: { label: 'Warranty card', plural: 'Warranty cards', icon: 'ribbon-outline' },
  other: { label: 'Other', plural: 'Other', icon: 'document-outline' },
};

export function documentTypeMeta(value: string | null | undefined): { label: string; plural: string; icon: string } {
  return DOCUMENT_TYPE_META[(DOCUMENT_TYPES as readonly string[]).includes(value ?? '') ? value as DocumentTypeKey : 'other'];
}

export function fileKindLabel(mimeType: string | null | undefined): string {
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType?.startsWith('image/')) return 'Image';
  return 'File';
}

/** OCR (text recognition) state of a document. */
export function ocrStatusMeta(value: string | null | undefined): StatusMeta {
  switch (value) {
    case 'complete': return { label: 'Text ready', tone: 'success', icon: 'checkmark-circle' };
    case 'processing': return { label: 'Reading text', tone: 'info', icon: 'sync' };
    case 'pending': return { label: 'Text queued', tone: 'info', icon: 'time-outline' };
    case 'failed': return { label: 'Text failed', tone: 'danger', icon: 'alert-circle' };
    default: return { label: 'No text yet', tone: 'neutral', icon: 'scan-outline' };
  }
}

/** Invoice extraction state of a document. */
export function extractionStatusMeta(value: string | null | undefined): StatusMeta {
  switch (value) {
    case 'confirmed': return { label: 'Invoice data saved', tone: 'success', icon: 'checkmark-done' };
    case 'review': return { label: 'Awaiting review', tone: 'warning', icon: 'eye-outline' };
    case 'processing': return { label: 'Extracting', tone: 'info', icon: 'sync' };
    case 'failed': return { label: 'Extraction failed', tone: 'danger', icon: 'alert-circle' };
    case 'cancelled': return { label: 'Extraction cancelled', tone: 'neutral', icon: 'close-circle-outline' };
    default: return { label: 'Extraction pending', tone: 'neutral', icon: 'sparkles-outline' };
  }
}

export function warrantyStatusMeta(value: WarrantyStatus | string): StatusMeta {
  switch (value) {
    case 'active': return { label: 'Active', tone: 'success', icon: 'shield-checkmark' };
    case 'expiring_soon': return { label: 'Expiring soon', tone: 'warning', icon: 'time' };
    case 'expired': return { label: 'Expired', tone: 'danger', icon: 'close-circle' };
    case 'no_warranty': return { label: 'No warranty', tone: 'neutral', icon: 'remove-circle-outline' };
    default: return { label: 'Expiry unknown', tone: 'neutral', icon: 'help-circle-outline' };
  }
}

/** Human wording for days until (or since) expiry. */
export function daysRemainingLabel(days: number | null): string {
  if (days === null) return 'No expiry date';
  if (days === 0) return 'Expires today';
  if (days < 0) return `${Math.abs(days)} day${days === -1 ? '' : 's'} overdue`;
  return `${days} day${days === 1 ? '' : 's'} left`;
}

/** Time-of-day greeting for the overview header. */
export function greetingFor(hour: number): string {
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
