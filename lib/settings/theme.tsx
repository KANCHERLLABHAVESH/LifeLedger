import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, Platform, StatusBar, useColorScheme } from 'react-native';

import { isThemePreference, resolveTheme, type ResolvedTheme, type ThemePreference } from './model';

/**
 * Design tokens. Screens use these instead of hard-coded colours so Light, Dark and System all work.
 * Text tokens are chosen to meet WCAG AA (4.5:1) on `background`, `surface` and `card`; see theme tests.
 */
export type AppPalette = {
  /** Screen background. */ background: string;
  /** Raised containers: cards, sheets, dialogs. */ surface: string; card: string;
  /** Subtle fills: chips, table rows, secondary panels. */ surfaceMuted: string;
  inputBackground: string; inputBorder: string;
  border: string; borderStrong: string;
  /** Navigation chrome (sidebar and mobile tab bar): dark emerald in both themes. */
  sidebar: string; sidebarBorder: string; sidebarText: string; sidebarTextMuted: string; sidebarActive: string; sidebarActiveText: string;
  /** Primary text. */ text: string;
  /** Secondary text: labels, metadata. */ textMuted: string;
  /** Placeholders and de-emphasised hints. */ textSubtle: string;
  primary: string; primaryText: string; primarySoft: string; link: string;
  danger: string; dangerText: string; dangerSoft: string;
  warning: string; warningSoft: string;
  success: string; successSoft: string;
  /** Neutral informational accent (counts, "info" badges). */ info: string; infoSoft: string;
  disabled: string; disabledText: string;
  overlay: string; shadow: string;
};

/**
 * LifeLedger's green and mint identity. Light keeps the paper-like canvas; dark uses deep charcoal
 * surfaces. Both share a dark emerald navigation rail with mint accents.
 */
export const PALETTES: Record<ResolvedTheme, AppPalette> = {
  light: {
    background: '#f3f5f3', surface: '#ffffff', card: '#ffffff', surfaceMuted: '#eef2ef',
    inputBackground: '#fbfcfb', inputBorder: '#d3ddd6', border: '#e2e8e4', borderStrong: '#c5d1c9',
    sidebar: '#0f3a2f', sidebarBorder: '#1c4c3f', sidebarText: '#eef7f3', sidebarTextMuted: '#a9cabd', sidebarActive: '#1d5646', sidebarActiveText: '#8ff0c9',
    text: '#16241e', textMuted: '#53635b', textSubtle: '#74827b',
    primary: '#12715a', primaryText: '#ffffff', primarySoft: '#e0f1e9', link: '#12715a',
    danger: '#a63a2e', dangerText: '#ffffff', dangerSoft: '#fdeeeb',
    warning: '#84560c', warningSoft: '#fdf1d6',
    success: '#12715a', successSoft: '#e0f1e9',
    info: '#2f5d7c', infoSoft: '#e5eff6',
    disabled: '#dfe5e1', disabledText: '#525f58',
    overlay: 'rgba(10, 22, 17, 0.5)', shadow: '#0f2a21',
  },
  dark: {
    background: '#0d1110', surface: '#151a18', card: '#151a18', surfaceMuted: '#1b2220',
    inputBackground: '#111614', inputBorder: '#303b37', border: '#232b28', borderStrong: '#35413c',
    sidebar: '#0a231c', sidebarBorder: '#163a2f', sidebarText: '#e6f3ed', sidebarTextMuted: '#93b5a7', sidebarActive: '#14382d', sidebarActiveText: '#7ee6bf',
    text: '#e7eeea', textMuted: '#a2b0a9', textSubtle: '#7f8e87',
    primary: '#5fd3a8', primaryText: '#05231a', primarySoft: '#15322a', link: '#74e0b9',
    danger: '#f08a7e', dangerText: '#1a0d0b', dangerSoft: '#371e1b',
    warning: '#e9bd68', warningSoft: '#332a15',
    success: '#5fd3a8', successSoft: '#15322a',
    info: '#8fc3e6', infoSoft: '#16283a',
    disabled: '#232b28', disabledText: '#a1aea8',
    overlay: 'rgba(0, 0, 0, 0.62)', shadow: '#000000',
  },
};

export const THEME_STORAGE_KEY = 'lifeledger-theme-preference';

/** The theme is a device preference: each phone or browser keeps its own choice. */
export const themeStorage = {
  async read(): Promise<ThemePreference> {
    try {
      const raw = Platform.OS === 'web'
        ? (typeof window !== 'undefined' ? window.localStorage.getItem(THEME_STORAGE_KEY) : null)
        : await SecureStore.getItemAsync(THEME_STORAGE_KEY);
      return isThemePreference(raw) ? raw : 'system';
    } catch { return 'system'; }
  },
  async write(value: ThemePreference): Promise<void> {
    if (Platform.OS === 'web') { if (typeof window !== 'undefined') window.localStorage.setItem(THEME_STORAGE_KEY, value); return; }
    await SecureStore.setItemAsync(THEME_STORAGE_KEY, value);
  },
};

type ThemeState = { preference: ThemePreference; resolved: ResolvedTheme; colors: AppPalette; setPreference: (value: ThemePreference) => Promise<void> };

const ThemeContext = createContext<ThemeState>({ preference: 'system', resolved: 'light', colors: PALETTES.light, setPreference: async () => undefined });

/** What the app should look like for a saved preference and the device's reported scheme. */
export function themeStateFor(preference: ThemePreference, system: string | null | undefined): { preference: ThemePreference; resolved: ResolvedTheme; colors: AppPalette } {
  const resolved = resolveTheme(preference, system === 'dark' ? 'dark' : system === 'light' ? 'light' : null);
  return { preference, resolved, colors: PALETTES[resolved] };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    let active = true;
    void themeStorage.read().then((value) => { if (active) setPreferenceState(value); });
    return () => { active = false; };
  }, []);

  const setPreference = useCallback(async (value: ThemePreference) => {
    if (!isThemePreference(value)) return;
    setPreferenceState(value);
    await themeStorage.write(value);
  }, []);

  const value = useMemo(() => ({ ...themeStateFor(preference, system), setPreference }), [preference, system, setPreference]);

  // Native: make OS-drawn UI (alerts, keyboard, date pickers) follow the in-app choice. 'auto' restores
  // the system setting, so useColorScheme() keeps reporting the real device theme for "System".
  useEffect(() => { applyNativeAppearance(preference); }, [preference]);
  // Web: browser-drawn controls, scrollbars and the page behind the app follow the resolved theme.
  useEffect(() => { applyWebAppearance(value.resolved, value.colors.background); }, [value.resolved, value.colors.background]);

  return <ThemeContext.Provider value={value}>
    {Platform.OS === 'web' ? null : <StatusBar barStyle={value.resolved === 'dark' ? 'light-content' : 'dark-content'} />}
    {children}
  </ThemeContext.Provider>;
}

export function useAppTheme(): ThemeState {
  return useContext(ThemeContext);
}

/**
 * Builds a StyleSheet from the active palette. Pass a module-level factory so styles are rebuilt
 * only when the resolved theme changes.
 */
export function useThemedStyles<T>(factory: (palette: AppPalette) => T): T {
  const { colors } = useAppTheme();
  return useMemo(() => factory(colors), [factory, colors]);
}

export function applyNativeAppearance(preference: ThemePreference): void {
  if (Platform.OS === 'web' || typeof Appearance.setColorScheme !== 'function') return;
  try { Appearance.setColorScheme(preference === 'system' ? 'auto' : preference); } catch { /* older native module */ }
}

export function applyWebAppearance(resolved: ResolvedTheme, background: string): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.documentElement.style.colorScheme = resolved;
  document.body.style.backgroundColor = background;
}
