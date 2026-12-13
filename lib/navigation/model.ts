/**
 * The app's navigation destinations, shared by the desktop sidebar, the mobile tab bar and the "More" sheet.
 * Routes are the existing Expo Router paths; nothing here adds or renames a route.
 */
export type NavKey =
  | 'overview' | 'search' | 'documents' | 'coverage' | 'products' | 'warranties'
  | 'notifications' | 'notificationPreferences' | 'profile' | 'settings';

export type NavIcon =
  | 'grid-outline' | 'search-outline' | 'document-text-outline' | 'shield-checkmark-outline' | 'cube-outline'
  | 'ribbon-outline' | 'notifications-outline' | 'options-outline' | 'person-circle-outline' | 'settings-outline';

export type NavItem = { key: NavKey; label: string; shortLabel: string; href: string; icon: NavIcon };
export type NavGroup = { title: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { key: 'overview', label: 'Overview', shortLabel: 'Home', href: '/(app)', icon: 'grid-outline' },
      { key: 'search', label: 'Unified search', shortLabel: 'Search', href: '/(app)/search', icon: 'search-outline' },
      { key: 'documents', label: 'Documents', shortLabel: 'Documents', href: '/(app)/documents', icon: 'document-text-outline' },
    ],
  },
  {
    title: 'Coverage',
    items: [
      { key: 'coverage', label: 'Warranty dashboard', shortLabel: 'Coverage', href: '/(app)/coverage', icon: 'shield-checkmark-outline' },
      { key: 'products', label: 'Products', shortLabel: 'Products', href: '/(app)/products', icon: 'cube-outline' },
      { key: 'warranties', label: 'Warranties', shortLabel: 'Warranties', href: '/(app)/warranties', icon: 'ribbon-outline' },
    ],
  },
  {
    title: 'Account',
    items: [
      { key: 'notifications', label: 'Notifications', shortLabel: 'Alerts', href: '/(app)/notifications', icon: 'notifications-outline' },
      { key: 'notificationPreferences', label: 'Notification preferences', shortLabel: 'Alert settings', href: '/(app)/notification-preferences', icon: 'options-outline' },
      { key: 'profile', label: 'Profile', shortLabel: 'Profile', href: '/(app)/profile', icon: 'person-circle-outline' },
      { key: 'settings', label: 'Settings', shortLabel: 'Settings', href: '/(app)/settings', icon: 'settings-outline' },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap(group => group.items);

/** Destinations shown directly in the mobile tab bar (the centre "Add" action and "More" are separate). */
export const TAB_KEYS: NavKey[] = ['overview', 'documents', 'warranties'];

const PREFIXES: [NavKey, string[]][] = [
  ['search', ['/search']],
  ['documents', ['/documents', '/document/', '/new-document']],
  ['coverage', ['/coverage']],
  ['products', ['/products', '/product/', '/new-product']],
  ['warranties', ['/warranties', '/warranty/', '/new-warranty']],
  ['notificationPreferences', ['/notification-preferences']],
  ['notifications', ['/notifications']],
  ['profile', ['/profile', '/account-settings', '/delete-account']],
  ['settings', ['/settings', '/update-password']],
];

/**
 * Which destination a pathname belongs to, for the active indicator. Expo Router reports paths without
 * route groups, e.g. "/document/123" or "/". Unknown paths highlight nothing.
 */
export function activeNavKey(pathname: string | null | undefined): NavKey | null {
  const path = (pathname ?? '').replace(/\/\([^/]+\)/g, '').replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/index') return 'overview';
  for (const [key, prefixes] of PREFIXES) {
    if (prefixes.some(prefix => (prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix || path.startsWith(`${prefix}/`)))) return key;
  }
  return null;
}
