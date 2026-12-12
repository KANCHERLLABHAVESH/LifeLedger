export const EXPIRING_SOON_DAYS = 30;
export type WarrantyStatus = 'active' | 'expiring_soon' | 'expired' | 'unknown';

function parseDate(value: string): { year: number; month: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? { year, month, day } : null;
}

export function isValidDateOnly(value: string): boolean { return parseDate(value) !== null; }

export function calculateExpiryDate(startDate: string, duration: number, unit: 'months' | 'years'): string | null {
  const start = parseDate(startDate);
  if (!start || !Number.isInteger(duration) || duration < 1) return null;
  const totalMonths = duration * (unit === 'years' ? 12 : 1);
  const absoluteMonth = start.year * 12 + start.month - 1 + totalMonths;
  const year = Math.floor(absoluteMonth / 12);
  const monthIndex = absoluteMonth % 12;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const day = Math.min(start.day, lastDay);
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function remainingWarrantyDays(expiryDate: string, today = new Date()): number | null {
  const expiry = parseDate(expiryDate);
  if (!expiry) return null;
  const expiryUtc = Date.UTC(expiry.year, expiry.month - 1, expiry.day);
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.ceil((expiryUtc - todayUtc) / 86_400_000);
}

export function getWarrantyStatus(expiryDate: string | null, today = new Date(), thresholdDays = EXPIRING_SOON_DAYS): WarrantyStatus {
  if (!expiryDate || !Number.isInteger(thresholdDays) || thresholdDays < 0) return 'unknown';
  const days = remainingWarrantyDays(expiryDate, today);
  if (days === null) return 'unknown';
  if (days < 0) return 'expired';
  return days <= thresholdDays ? 'expiring_soon' : 'active';
}
