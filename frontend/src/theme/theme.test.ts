import { describe, expect, it } from 'vitest';
import type { CssVarsTheme } from '@mui/material/styles';
import { accents } from './accents.js';
import { createLcaTheme, m3Shape } from './theme.js';
import { m3ColorRoles } from './m3-scheme.js';
import { m3Tokens } from './m3-tokens.generated.js';
import { BRAND_SEED_COLOR } from './brand.js';

describe('m3-tokens.generated.ts', () => {
  it('matches the brand seed (run `npm run theme:generate` after changing brand.ts)', () => {
    expect(m3Tokens).toEqual({
      seed: BRAND_SEED_COLOR,
      light: m3ColorRoles(BRAND_SEED_COLOR, 'light'),
      dark: m3ColorRoles(BRAND_SEED_COLOR, 'dark'),
    });
  });
});

describe('createLcaTheme', () => {
  // cssVariables mode: the runtime object is a CssVarsTheme (createTheme's return type is narrower).
  const theme = createLcaTheme() as unknown as CssVarsTheme & {
    generateStyleSheets: () => Record<string, unknown>[];
  };
  const { light, dark } = m3Tokens;

  it('maps M3 roles onto MUI palette slots for both colour schemes', () => {
    const schemes = theme.colorSchemes;
    expect(schemes.light?.palette.primary.main).toBe(accents.light.orange.text);
    expect(schemes.light?.palette.primary.contrastText).toBe(light.onPrimary);
    expect(schemes.light?.palette.background.default).toBe(light.surface);
    expect(schemes.light?.palette.background.paper).toBe(light.surfaceContainerLowest);
    expect(schemes.dark?.palette.background.paper).toBe(dark.surfaceContainerLow);
    expect(schemes.dark?.palette.primary.main).toBe(accents.dark.orange.text);
    expect(schemes.dark?.palette.text.primary).toBe(dark.onSurface);
    expect(schemes.light?.palette.m3.surfaceContainerLow).toBe(light.surfaceContainerLow);
  });

  it('follows the OS colour scheme through CSS media queries', () => {
    const css = JSON.stringify(theme.generateStyleSheets());
    expect(css).toContain('prefers-color-scheme: dark');
  });

  it('uses sentence-case buttons and the compact type scale', () => {
    expect(theme.typography.button.textTransform).toBe('none');
    expect(theme.typography.h6.fontSize).toBe('1.0625rem'); // section title, 17px
    expect(theme.typography.body1.fontSize).toBe('0.9375rem'); // 15px
  });

  it('uses the M3 shape scale', () => {
    expect(theme.shape.borderRadius).toBe(m3Shape.small);
  });
});
