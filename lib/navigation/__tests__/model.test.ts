import { describe, expect, it } from '@jest/globals';
import { activeNavKey, NAV_ITEMS, TAB_KEYS } from '../model';

describe('activeNavKey', () => {
  it.each([
    ['/', 'overview'], ['', 'overview'], [null, 'overview'], ['/(app)', 'overview'],
    ['/search', 'search'],
    ['/documents', 'documents'], ['/document/abc', 'documents'], ['/document/abc/extraction-review', 'documents'], ['/new-document', 'documents'],
    ['/coverage', 'coverage'],
    ['/products', 'products'], ['/product/1/edit', 'products'], ['/new-product', 'products'],
    ['/warranties', 'warranties'], ['/warranty/9', 'warranties'], ['/new-warranty', 'warranties'],
    ['/notifications', 'notifications'], ['/notification-preferences', 'notificationPreferences'],
    ['/profile', 'profile'], ['/account-settings', 'profile'], ['/delete-account', 'profile'],
    ['/settings', 'settings'], ['/update-password', 'settings'], ['/(app)/settings/', 'settings'],
  ] as const)('%s → %s', (path, key) => expect(activeNavKey(path)).toBe(key));

  it('does not match look-alike paths', () => {
    expect(activeNavKey('/documentsx')).toBeNull();
    expect(activeNavKey('/unknown')).toBeNull();
  });
});

describe('navigation model', () => {
  it('keeps every existing destination exactly once', () => {
    const hrefs = NAV_ITEMS.map(item => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs.sort()).toEqual(['/(app)', '/(app)/coverage', '/(app)/documents', '/(app)/notification-preferences', '/(app)/notifications', '/(app)/products', '/(app)/profile', '/(app)/search', '/(app)/settings', '/(app)/warranties'].sort());
  });
  it('tab bar keys exist', () => {
    for (const key of TAB_KEYS) expect(NAV_ITEMS.some(item => item.key === key)).toBe(true);
  });
});
