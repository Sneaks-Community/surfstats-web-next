import { afterEach, describe, expect, it, vi } from 'vitest';

const THEME_VARS = [
  'THEME_PRIMARY',
  'THEME_SECONDARY',
  'THEME_LIGHT_PRIMARY',
  'THEME_LIGHT_SECONDARY',
  'THEME_DARK_PRIMARY',
  'THEME_DARK_SECONDARY',
  'THEME_LIGHT_BACKGROUND',
  'THEME_DARK_BACKGROUND',
];

// The config is cached at module scope, so each case needs a fresh module.
async function styles(env: Record<string, string> = {}) {
  vi.resetModules();
  Object.assign(process.env, env);
  const { generateThemeStyles } = await import('../lib/theme-config');
  return generateThemeStyles();
}

afterEach(() => {
  for (const name of THEME_VARS) process.env[name] = '';
});

// These values are injected as CSS from the root layout, so an unknown family
// must not throw a TypeError and 500 every route.
describe('generateThemeStyles', () => {
  it('emits the emerald/cyan defaults with nothing set', async () => {
    const css = await styles();

    expect(css).toContain('--color-primary: #10b981');
    expect(css).not.toContain('undefined');
  });

  it('applies valid families', async () => {
    const css = await styles({ THEME_PRIMARY: 'blue', THEME_DARK_BACKGROUND: 'slate' });

    expect(css).toContain('--color-primary-500: #3b82f6');
    expect(css).not.toContain('undefined');
  });

  it('falls back to the default for unknown, mis-cased, or prototype values', async () => {
    for (const value of ['notacolor', 'Emerald', 'blue-500', 'constructor', 'toString', '']) {
      const css = await styles({ THEME_PRIMARY: value });

      expect(css, value).toContain('--color-primary: #10b981');
      expect(css, value).not.toContain('undefined');
    }
  });

  it('lets a per-scheme override win over the shared family', async () => {
    const css = await styles({ THEME_PRIMARY: 'blue', THEME_DARK_PRIMARY: 'rose' });

    expect(css).toContain('--color-primary-500: #f43f5e');
  });
});

/** One theme block's custom properties, by name. */
function vars(css: string, theme: 'Dark' | 'Light'): Record<string, string> {
  const block = css.split(`/* ${theme} theme`)[1].split('}')[0];
  return Object.fromEntries([...block.matchAll(/--color-([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
}

// Families and backgrounds come from env, so AA has to hold for every pair, not just the default.
describe('accessible accent and placeholder colors', () => {
  it('reach 4.5:1 for every family on every background, in both themes', async () => {
    const { COLOR_FAMILIES, BACKGROUND_FAMILIES, contrastRatio } = await import('../lib/theme-config');
    for (const family of COLOR_FAMILIES) {
      for (const background of BACKGROUND_FAMILIES) {
        const css = await styles({ THEME_PRIMARY: family, THEME_LIGHT_BACKGROUND: background, THEME_DARK_BACKGROUND: background });
        for (const theme of ['Dark', 'Light'] as const) {
          const v = vars(css, theme);
          const label = `${family} on ${background}, ${theme}`;
          for (const surface of [v.background, v.surface, v['surface-hover']]) {
            expect(contrastRatio(v.primary, surface), `${label}: text-primary`).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(v['text-placeholder'], surface), `${label}: placeholder`).toBeGreaterThanOrEqual(4.5);
          }
          expect(contrastRatio(v['on-primary'], v.primary), `${label}: text on bg-primary`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps shade 500 where it already passes', async () => {
    const css = await styles({ THEME_PRIMARY: 'emerald' });

    expect(vars(css, 'Dark').primary).toBe('#10b981');
    expect(vars(css, 'Light').primary).toBe('#065f46');
  });
});
