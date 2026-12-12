import { describe, expect, test } from '@jest/globals';
import { calculateExpiryDate, getWarrantyStatus, isValidDateOnly, remainingWarrantyDays } from '../logic';

describe('warranty date logic', () => {
  test('calculates a year duration over leap day while clamping the day', () => {
    expect(calculateExpiryDate('2024-02-29', 1, 'years')).toBe('2025-02-28');
  });
  test('clamps month-end additions', () => {
    expect(calculateExpiryDate('2025-01-31', 1, 'months')).toBe('2025-02-28');
    expect(calculateExpiryDate('2024-01-31', 1, 'months')).toBe('2024-02-29');
  });
  test('uses calendar-day arithmetic for remaining days', () => {
    expect(remainingWarrantyDays('2025-01-02', new Date(2025, 0, 1, 23, 50))).toBe(1);
  });
  test('classifies active, expiring soon, and expired consistently', () => {
    const today = new Date(2025, 0, 1);
    expect(getWarrantyStatus('2025-03-01', today)).toBe('active');
    expect(getWarrantyStatus('2025-01-31', today)).toBe('expiring_soon');
    expect(getWarrantyStatus('2024-12-31', today)).toBe('expired');
    expect(getWarrantyStatus(null, today)).toBe('unknown');
  });
  test('rejects invalid dates and durations', () => {
    expect(isValidDateOnly('2025-02-29')).toBe(false);
    expect(isValidDateOnly('2024-02-29')).toBe(true);
    expect(calculateExpiryDate('2025-02-31', 1, 'months')).toBeNull();
    expect(calculateExpiryDate('2025-01-01', 0, 'years')).toBeNull();
  });
});
