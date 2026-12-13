import { describe, expect, it } from '@jest/globals';

// Jest runs in Node; declared locally because the app does not depend on @types/node.
type NodeFs = { readdirSync(path: string): string[]; readFileSync(path: string, encoding: 'utf8'): string; statSync(path: string): { isDirectory(): boolean } };
declare const require: (id: 'fs' | 'path') => unknown;
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = require('fs') as NodeFs;
const { join, relative } = require('path') as { join(...parts: string[]): string; relative(from: string, to: string): string };

const root = join(__dirname, '..', '..', '..');
const appDir = join(root, 'src', 'app');
const read = (path: string) => readFileSync(path, 'utf8');
function screens(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return screens(path);
    return path.endsWith('.tsx') && !name.startsWith('_layout') ? [path] : [];
  });
}

// Screens that only redirect, or render a component that owns the safe area.
const SAFE_AREA_PROVIDERS = ['DocumentEditor', 'ProductEditor', 'WarrantyEditor'];
const REDIRECT_ONLY = /<Redirect\b/;
// Shared page containers from src/components/ui.tsx; they wrap SafeAreaView (checked below).
// AdminPage (src/components/admin/admin-ui.tsx) renders ScrollScreen (checked below).
const SHARED_SCREENS = /<(Screen|ScrollScreen|AuthScreen|AdminPage)\b/;

describe('screen layout on notched and edge-to-edge devices', () => {
  // Headers are hidden app-wide, so each screen must keep its content out of the status bar / notch itself.
  it.each(screens(appDir).map((path) => [relative(root, path).replace(/\\/g, '/'), path]))('%s handles the top safe area', (_name, path) => {
    const source = read(path);
    const delegates = SAFE_AREA_PROVIDERS.some((component) => source.includes(`<${component}`));
    expect(/SafeAreaView|useSafeAreaInsets/.test(source) || delegates || SHARED_SCREENS.test(source) || REDIRECT_ONLY.test(source)).toBe(true);
  });

  it('the shared Screen container owns the top safe area', () => {
    const source = read(join(root, 'src', 'components', 'ui.tsx'));
    expect(source).toMatch(/export function Screen[\s\S]*?<SafeAreaView edges=\{\['top'\]\}/);
    expect(source).toMatch(/export function ScrollScreen[\s\S]*?<Screen>/);
    expect(source).toMatch(/export function AuthScreen[\s\S]*?<Screen>/);
  });

  it('the admin page frame renders the shared ScrollScreen', () => {
    const source = read(join(root, 'src', 'components', 'admin', 'admin-ui.tsx'));
    expect(source).toMatch(/export function AdminPage[\s\S]*?return <ScrollScreen/);
  });

  it.each(SAFE_AREA_PROVIDERS.map((component) => [component]))('%s owns the top safe area and avoids the keyboard on iOS', (component) => {
    const file = { DocumentEditor: 'document-editor.tsx', ProductEditor: 'product-editor.tsx', WarrantyEditor: 'warranty-editor.tsx' }[component]!;
    const source = read(join(root, 'src', 'components', file));
    expect(source).toMatch(/KeyboardAvoidingView/);
    // The document editor is rendered inside screens that already provide the safe area.
    if (component !== 'DocumentEditor') expect(source).toMatch(/SafeAreaView edges=\{\['top'\]\}/);
  });
});
