import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockGet = jest.fn<(key: string) => Promise<string | null>>();
const mockSet = jest.fn<(key: string, value: string) => Promise<void>>();
jest.mock('expo-secure-store', () => ({ getItemAsync: (key: string) => mockGet(key), setItemAsync: (key: string, value: string) => mockSet(key, value) }));

import { Appearance, Platform } from 'react-native';

import { PALETTES, THEME_STORAGE_KEY, applyNativeAppearance, themeStateFor, themeStorage, type AppPalette } from '../theme';

beforeEach(() => { jest.clearAllMocks(); mockSet.mockResolvedValue(undefined); });

describe('theme switching and system detection', () => {
  it('follows the device scheme only when the preference is "system"', () => {
    expect(themeStateFor('system', 'dark')).toMatchObject({ resolved: 'dark', colors: PALETTES.dark });
    expect(themeStateFor('system', 'light')).toMatchObject({ resolved: 'light', colors: PALETTES.light });
    expect(themeStateFor('system', null).resolved).toBe('light');
    expect(themeStateFor('system', 'unspecified').resolved).toBe('light');
  });
  it('applies an explicit choice regardless of the device scheme', () => {
    expect(themeStateFor('dark', 'light')).toMatchObject({ resolved: 'dark', colors: PALETTES.dark });
    expect(themeStateFor('light', 'dark')).toMatchObject({ resolved: 'light', colors: PALETTES.light });
  });
  it('makes native UI follow the in-app choice and restores the system setting for "system"', () => {
    if (Platform.OS === 'web') return;
    const spy = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
    applyNativeAppearance('dark');
    applyNativeAppearance('light');
    applyNativeAppearance('system');
    expect(spy.mock.calls.map((call) => call[0])).toEqual(['dark', 'light', 'auto']);
    spy.mockRestore();
  });
});

describe('theme persistence (native)', () => {
  it('reads a saved preference', async () => {
    mockGet.mockResolvedValue('dark');
    await expect(themeStorage.read()).resolves.toBe('dark');
    expect(mockGet).toHaveBeenCalledWith(THEME_STORAGE_KEY);
  });
  it('falls back to system for missing, corrupt or unreadable values', async () => {
    mockGet.mockResolvedValue(null);
    await expect(themeStorage.read()).resolves.toBe('system');
    mockGet.mockResolvedValue('neon');
    await expect(themeStorage.read()).resolves.toBe('system');
    mockGet.mockRejectedValue(new Error('keychain locked'));
    await expect(themeStorage.read()).resolves.toBe('system');
  });
  it('writes the chosen preference so it survives a restart', async () => {
    await themeStorage.write('light');
    expect(mockSet).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'light');
    mockGet.mockResolvedValue('light');
    await expect(themeStorage.read()).resolves.toBe('light');
  });
});

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255)
    .map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

describe.each(['light', 'dark'] as const)('%s palette', (mode) => {
  const palette: AppPalette = PALETTES[mode];
  it('defines every token', () => {
    expect(Object.keys(palette).sort()).toEqual(Object.keys(PALETTES.light).sort());
  });
  it.each(['background', 'surface', 'card', 'surfaceMuted', 'inputBackground'] as const)('body and secondary text meet AA (4.5:1) on %s', (surface) => {
    expect(contrast(palette.text, palette[surface])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.textMuted, palette[surface])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.primary, palette[surface])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.link, palette[surface])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.danger, palette[surface])).toBeGreaterThanOrEqual(4.5);
  });
  it('status, button and hint colours stay legible', () => {
    expect(contrast(palette.primaryText, palette.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.dangerText, palette.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.primary, palette.primarySoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.danger, palette.dangerSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.warning, palette.warningSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.warning, palette.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.success, palette.successSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.disabledText, palette.disabled)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.textSubtle, palette.inputBackground)).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.info, palette.infoSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.info, palette.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.success, palette.surface)).toBeGreaterThanOrEqual(4.5);
  });
  it('navigation rail text stays legible on the emerald sidebar', () => {
    expect(contrast(palette.sidebarText, palette.sidebar)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.sidebarTextMuted, palette.sidebar)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.sidebarActiveText, palette.sidebarActive)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.sidebarText, palette.sidebarActive)).toBeGreaterThanOrEqual(4.5);
  });
});

// Jest runs in Node; declared locally because the app does not depend on @types/node.
type NodeFs = { readdirSync(path: string): string[]; readFileSync(path: string, encoding: 'utf8'): string; statSync(path: string): { isDirectory(): boolean } };
declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;

describe('theme coverage', () => {
  const { readdirSync, readFileSync, statSync } = require('fs') as NodeFs;
  const { join } = require('path') as { join(...parts: string[]): string };
  it('screens and components use theme tokens instead of hard-coded colours', () => {
    const root = join(__dirname, '..', '..', '..', 'src');
    const files: string[] = [];
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (path.endsWith('.tsx')) files.push(path); } };
    walk(root);
    const offenders = files.filter((file) => /['"](#[0-9a-fA-F]{3,8}|white|black|rgba?\([^)]*\))['"]/.test(readFileSync(file, 'utf8')));
    expect(files.length).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
    // Unstyled <Text> renders black on web and native, which disappears on dark surfaces (regression: products chips, sign-in).
    const bareText = files.filter((file) => /<Text>/.test(readFileSync(file, 'utf8')));
    expect(bareText).toEqual([]);
    // Inputs without a themed placeholder colour show browser/OS defaults that read like typed values in dark mode.
    const unthemedPlaceholders = files.filter((file) => (readFileSync(file, 'utf8').match(/<TextInput[\s\S]*?\/>/g) ?? [])
      .some((tag) => /placeholder=/.test(tag) && !/placeholderTextColor=/.test(tag)));
    expect(unthemedPlaceholders).toEqual([]);
  });
});
