import { describe, expect, it } from 'vitest';
import { m3ColorRoles } from './m3-scheme.js';
import { BRAND_SEED_COLOR } from './brand.js';

/** WCAG 2.x relative luminance contrast ratio between two #RRGGBB colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, b2] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('m3ColorRoles', () => {
  it('returns every role as a #rrggbb string', () => {
    const roles = m3ColorRoles(BRAND_SEED_COLOR, 'light');
    for (const value of Object.values(roles)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('keeps the brand colour itself as the primary container (Fidelity scheme)', () => {
    expect(m3ColorRoles(BRAND_SEED_COLOR, 'light').primaryContainer).toBe(
      BRAND_SEED_COLOR.toLowerCase(),
    );
  });

  it('is deterministic for the same seed', () => {
    expect(m3ColorRoles('#1F5FBF', 'light')).toEqual(m3ColorRoles('#1f5fbf', 'light'));
  });

  it('produces a light surface in light mode and a dark one in dark mode', () => {
    const light = m3ColorRoles(BRAND_SEED_COLOR, 'light');
    const dark = m3ColorRoles(BRAND_SEED_COLOR, 'dark');
    expect(contrast(light.surface, '#000000')).toBeGreaterThan(contrast(dark.surface, '#000000'));
  });

  it.each(['light', 'dark'] as const)('meets WCAG AA for text pairs in %s mode', (mode) => {
    const r = m3ColorRoles(BRAND_SEED_COLOR, mode);
    expect(contrast(r.primary, r.onPrimary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(r.primaryContainer, r.onPrimaryContainer)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(r.surface, r.onSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(r.surface, r.onSurfaceVariant)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(r.surfaceContainerHigh, r.onSurfaceVariant)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(r.errorContainer, r.onErrorContainer)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('keeps %s surfaces neutral grey, not tinted', (mode) => {
    const roles = m3ColorRoles(BRAND_SEED_COLOR, mode);
    for (const role of [
      'surface',
      'surfaceContainer',
      'surfaceContainerHigh',
      'outline',
    ] as const) {
      const hex = roles[role];
      expect(hex.slice(1, 3), role).toBe(hex.slice(3, 5));
      expect(hex.slice(3, 5), role).toBe(hex.slice(5, 7));
    }
    // The accents still carry the brand.
    expect(
      new Set([roles.primary.slice(1, 3), roles.primary.slice(3, 5), roles.primary.slice(5, 7)])
        .size,
    ).toBeGreaterThan(1);
  });

  it('rejects a malformed seed instead of producing a garbage palette', () => {
    expect(() => m3ColorRoles('blue', 'light')).toThrow(/#RRGGBB/);
  });
});
