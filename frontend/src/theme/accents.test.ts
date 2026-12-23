import { describe, expect, it } from 'vitest';
import { contrast } from '../test/contrast.js';
import { ACCENT_NAMES, accentAt, accents } from './accents.js';
import { m3Tokens } from './m3-tokens.generated.js';

describe('accents', () => {
  it.each(['light', 'dark'] as const)('has readable text (WCAG AA) in %s mode', (mode) => {
    for (const name of ACCENT_NAMES) {
      const { tint, text } = accents[mode][name];
      expect(contrast(tint, text), `${name} on its tint`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(m3Tokens[mode].surface, text), `${name} on the page`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('gives neighbouring tiles different colours, and starts over at the end', () => {
    expect(accentAt(0)).not.toBe(accentAt(1));
    expect(accentAt(ACCENT_NAMES.length)).toBe(accentAt(0));
  });
});
