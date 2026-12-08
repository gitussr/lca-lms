import { createTheme } from '@mui/material/styles';
import type { PaletteOptions, Theme } from '@mui/material/styles';
import type { M3ColorRoles, M3Tokens } from './m3-scheme.js';
import { m3Tokens } from './m3-tokens.generated.js';

declare module '@mui/material/styles' {
  interface Palette {
    /** Every Material 3 colour role, for surfaces MUI's palette has no slot for. */
    m3: M3ColorRoles;
  }
  interface PaletteOptions {
    m3?: M3ColorRoles;
  }
}

/**
 * Map M3 roles onto MUI's palette slots so stock MUI components render with M3
 * colours. MUI derives `light`/`dark` (hover/active shades) itself; M3 container
 * roles live under `palette.m3`.
 */
function paletteFromRoles(roles: M3ColorRoles): PaletteOptions {
  return {
    primary: {
      main: roles.primary,
      contrastText: roles.onPrimary,
    },
    secondary: {
      main: roles.secondary,
      contrastText: roles.onSecondary,
    },
    error: {
      main: roles.error,
      contrastText: roles.onError,
    },
    background: { default: roles.surface, paper: roles.surface },
    text: { primary: roles.onSurface, secondary: roles.onSurfaceVariant },
    divider: roles.outlineVariant,
    m3: roles,
  };
}

/** M3 type scale (Roboto, sizes/line-heights in px from the M3 spec) mapped to MUI variants. */
const typeScale = (size: number, lineHeight: number, weight: number, tracking: number) => ({
  fontSize: `${size / 16}rem`,
  lineHeight: `${lineHeight / 16}rem`,
  fontWeight: weight,
  letterSpacing: `${tracking / 16}rem`,
});

/** M3 shape scale (corner radius, px). */
export const m3Shape = {
  extraSmall: 4,
  small: 8,
  medium: 12,
  large: 16,
  extraLarge: 28,
  full: 9999,
} as const;

/**
 * Build the app's MUI theme with Material 3 colour, type, shape and component
 * styling. Colours come from the pre-generated tokens for the brand seed.
 */
export function createLcaTheme(tokens: M3Tokens = m3Tokens) {
  const m3 = (theme: Theme): M3ColorRoles => (theme.vars ?? theme).palette.m3;

  return createTheme({
    // Light/dark follow the OS setting via a CSS media query: no JS, no flash.
    cssVariables: { colorSchemeSelector: 'media' },
    colorSchemes: {
      light: { palette: paletteFromRoles(tokens.light) },
      dark: { palette: paletteFromRoles(tokens.dark) },
    },
    shape: { borderRadius: m3Shape.extraSmall },
    typography: {
      fontFamily: 'Roboto, system-ui, -apple-system, "Segoe UI", sans-serif',
      h1: typeScale(57, 64, 400, -0.25), // display-large
      h2: typeScale(45, 52, 400, 0), // display-medium
      h3: typeScale(36, 44, 400, 0), // display-small
      h4: typeScale(32, 40, 400, 0), // headline-large
      h5: typeScale(28, 36, 400, 0), // headline-medium
      h6: typeScale(24, 32, 400, 0), // headline-small
      subtitle1: typeScale(16, 24, 500, 0.15), // title-medium
      subtitle2: typeScale(14, 20, 500, 0.1), // title-small
      body1: typeScale(16, 24, 400, 0.5), // body-large
      body2: typeScale(14, 20, 400, 0.25), // body-medium
      caption: typeScale(12, 16, 400, 0.4), // body-small
      button: { ...typeScale(14, 20, 500, 0.1), textTransform: 'none' }, // label-large
      overline: { ...typeScale(11, 16, 500, 0.5), textTransform: 'none' }, // label-small
    },
    components: {
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: m3Shape.full, minHeight: 40, paddingInline: 24 },
          sizeSmall: { minHeight: 32, paddingInline: 16 },
          sizeLarge: { minHeight: 48, paddingInline: 32 },
          outlined: ({ theme }) => ({ borderColor: m3(theme).outline }),
        },
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: m3Shape.full } },
      },
      MuiPaper: {
        styleOverrides: { root: { backgroundImage: 'none' } },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: m3Shape.medium,
            borderColor: m3(theme).outlineVariant,
            backgroundColor: m3(theme).surface,
          }),
        },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: 'inherit' },
        styleOverrides: {
          root: ({ theme }) => ({
            backgroundColor: m3(theme).surfaceContainer,
            color: m3(theme).onSurface,
          }),
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          notchedOutline: ({ theme }) => ({ borderColor: m3(theme).outline }),
        },
      },
      MuiAlert: {
        styleOverrides: { root: { borderRadius: m3Shape.medium } },
      },
      MuiDialog: {
        styleOverrides: { paper: { borderRadius: m3Shape.extraLarge } },
      },
      MuiChip: {
        styleOverrides: { root: { borderRadius: m3Shape.small } },
      },
      MuiCircularProgress: {
        defaultProps: { thickness: 4 },
      },
    },
  });
}
