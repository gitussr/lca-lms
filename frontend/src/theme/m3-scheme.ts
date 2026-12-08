import { Hct, SchemeFidelity, argbFromHex, hexFromArgb } from '@material/material-color-utilities';

/**
 * Material 3 colour roles generated from one brand "seed" colour with Google's
 * official algorithm (`@material/material-color-utilities`, Fidelity scheme —
 * keeps the brand hue and vividness: `primaryContainer` is the seed itself,
 * `primary` a darker shade that stays readable with white text). Every colour in the UI comes from these roles;
 * components never hard-code hex values.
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
  return roles;
}
