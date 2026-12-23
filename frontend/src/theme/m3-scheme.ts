import {
  Hct,
  SchemeFidelity,
  TonalPalette,
  argbFromHex,
  hexFromArgb,
} from '@material/material-color-utilities';

/**
 * Material 3 colour roles generated from one brand "seed" colour with Google's
 * official algorithm (`@material/material-color-utilities`, Fidelity scheme —
 * keeps the brand hue and vividness: `primaryContainer` is the seed itself,
 * `primary` a darker shade that stays readable with white text). Every colour in the UI comes from these roles;
 * components never hard-code hex values.
 *
 * Neutral surfaces (dark: decision 2026-12-09; light: redesign 2026-12-23): the
 * Fidelity scheme tints surfaces with the seed's hue, which for the LCA orange
 * comes out as muddy brown in dark mode and pink-beige in light mode. Surfaces,
 * outlines and on-surface text are therefore taken from a neutral grey
 * palette instead, so the accent roles (primary, secondary, tertiary, error)
 * are the only colour on the page.
 *
 * Build-time only: the app imports the pre-generated `m3-tokens.generated.ts`
 * (see `scripts/generate-m3-tokens.ts`), never this module, so the colour
 * library stays out of the browser bundle.
 */
export interface M3ColorRoles {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  surface: string;
  onSurface: string;
  onSurfaceVariant: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
  outline: string;
  outlineVariant: string;
  scrim: string;
  shadow: string;
}

/** The generated token file's shape: the seed plus both colour schemes. */
export interface M3Tokens {
  seed: string;
  light: M3ColorRoles;
  dark: M3ColorRoles;
}

const ROLE_NAMES: readonly (keyof M3ColorRoles)[] = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'onPrimaryContainer',
  'secondary',
  'onSecondary',
  'secondaryContainer',
  'onSecondaryContainer',
  'tertiary',
  'onTertiary',
  'tertiaryContainer',
  'onTertiaryContainer',
  'error',
  'onError',
  'errorContainer',
  'onErrorContainer',
  'surface',
  'onSurface',
  'onSurfaceVariant',
  'surfaceDim',
  'surfaceBright',
  'surfaceContainerLowest',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'inverseSurface',
  'inverseOnSurface',
  'inversePrimary',
  'outline',
  'outlineVariant',
  'scrim',
  'shadow',
];

/** Generate the full M3 role set for a seed colour (`#RRGGBB`) in light or dark mode. */
export function m3ColorRoles(seedHex: string, mode: 'light' | 'dark'): M3ColorRoles {
  if (!/^#[0-9a-f]{6}$/i.test(seedHex)) {
    throw new Error(`Seed colour must be #RRGGBB, got "${seedHex}"`);
  }
  const scheme = new SchemeFidelity(Hct.fromInt(argbFromHex(seedHex)), mode === 'dark', 0);
  const roles = {} as M3ColorRoles;
  for (const name of ROLE_NAMES) {
    roles[name] = hexFromArgb(scheme[name]);
  }
  return {
    ...roles,
    // Text on the brand orange: the scheme's own tone only just passes AA, so go darker.
    onPrimaryContainer: hexFromArgb(scheme.primaryPalette.tone(10)),
    ...(mode === 'dark' ? neutralDarkSurfaces() : neutralLightSurfaces()),
  };
}

/**
 * The dark scheme's surface-family roles at their standard M3 tones, from a
 * zero-chroma (pure grey) palette — so dark backgrounds are charcoal rather
 * than tinted by the seed.
 */
function neutralDarkSurfaces(): Partial<M3ColorRoles> {
  const grey = TonalPalette.fromHueAndChroma(0, 0);
  const tone = (t: number): string => hexFromArgb(grey.tone(t));
  return {
    surface: tone(6),
    surfaceDim: tone(6),
    surfaceBright: tone(24),
    surfaceContainerLowest: tone(4),
    surfaceContainerLow: tone(10),
    surfaceContainer: tone(12),
    surfaceContainerHigh: tone(17),
    surfaceContainerHighest: tone(22),
    onSurface: tone(90),
    onSurfaceVariant: tone(80),
    inverseSurface: tone(90),
    inverseOnSurface: tone(20),
    outline: tone(60),
    outlineVariant: tone(30),
  };
}

/**
 * The light scheme's surface-family roles, also grey. `surface` (the page) is
 * a step darker than M3's tone 98 so white panels stand out without shadows.
 */
function neutralLightSurfaces(): Partial<M3ColorRoles> {
  const grey = TonalPalette.fromHueAndChroma(0, 0);
  const tone = (t: number): string => hexFromArgb(grey.tone(t));
  return {
    surface: tone(97),
    surfaceDim: tone(87),
    surfaceBright: tone(98),
    surfaceContainerLowest: tone(100),
    surfaceContainerLow: tone(96),
    surfaceContainer: tone(94),
    surfaceContainerHigh: tone(92),
    surfaceContainerHighest: tone(90),
    onSurface: tone(10),
    onSurfaceVariant: tone(38),
    inverseSurface: tone(20),
    inverseOnSurface: tone(95),
    outline: tone(60),
    outlineVariant: tone(89),
  };
}
