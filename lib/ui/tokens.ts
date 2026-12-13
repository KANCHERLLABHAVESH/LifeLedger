import { Platform, type ViewStyle } from 'react-native';

import type { AppPalette } from '@/lib/settings/theme';

/** 4-point spacing scale. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

export const radius = { sm: 8, md: 10, lg: 14, xl: 18, pill: 999 } as const;

/** Type scale: sizes and weights used across screens. */
export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.2 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '700' as const },
  body: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
  overline: { fontSize: 11, lineHeight: 14, fontWeight: '700' as const, letterSpacing: 1.4 },
} as const;

/** Content widths and layout breakpoints. */
export const layout = {
  /** Sidebar is shown on web at this width or more; below it the bottom tab bar is used. */
  sidebarBreakpoint: 1050,
  tabletBreakpoint: 700,
  contentMaxWidth: 1240,
  formMaxWidth: 760,
  sidebarWidth: 248,
  sidebarCollapsedWidth: 76,
  tabBarHeight: 62,
} as const;

/** Horizontal page padding for a window width. */
export function pagePadding(width: number): number {
  return width >= 1100 ? 32 : width >= layout.tabletBreakpoint ? 24 : 16;
}

/** Adds an alpha channel to a #rrggbb colour. */
export function withAlpha(hex: string, alpha: number): string {
  const clean = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#000000';
  const value = Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0');
  return `${clean}${value}`;
}

/**
 * Soft elevation. React Native 0.76+ and react-native-web both understand `boxShadow`; Android also gets
 * `elevation` for older renderers. Level 0 is flat.
 */
export function elevation(palette: AppPalette, level: 0 | 1 | 2 | 3): ViewStyle {
  if (level === 0) return {};
  const strength = palette.shadow === '#000000' ? 0.45 : 0.08;
  const shadows: Record<1 | 2 | 3, string> = {
    1: `0px 1px 2px ${withAlpha(palette.shadow, strength)}`,
    2: `0px 4px 14px ${withAlpha(palette.shadow, strength * 1.1)}`,
    3: `0px 14px 40px ${withAlpha(palette.shadow, strength * 1.6)}`,
  };
  return { boxShadow: shadows[level], ...(Platform.OS === 'android' ? { elevation: level * 2 } : {}) } as ViewStyle;
}

/** Hover/press transition on web; ignored by native renderers. */
export const webTransition: ViewStyle = Platform.OS === 'web'
  ? ({ transitionProperty: 'background-color, border-color, opacity, transform', transitionDuration: '140ms' } as unknown as ViewStyle)
  : {};
