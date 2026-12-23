import { createTheme } from '@mui/material/styles';
import type { PaletteOptions, Theme } from '@mui/material/styles';
import { accents, type Accents } from './accents.js';
import type { M3ColorRoles, M3Tokens } from './m3-scheme.js';
import { m3Tokens } from './m3-tokens.generated.js';

declare module '@mui/material/styles' {
  interface Palette {
    /** Every Material 3 colour role, for surfaces MUI's palette has no slot for. */
    m3: M3ColorRoles;
    /** The eight accent colours, see `accents.ts`. */
    accent: Accents;
  }
  interface PaletteOptions {
    m3?: M3ColorRoles;
    accent?: Accents;
  }
}

/**
 * Map M3 roles onto MUI's palette slots so stock MUI components render with M3
 * colours. MUI derives `light`/`dark` (hover/active shades) itself; M3 container
 * roles live under `palette.m3`. `panel` is what cards, tables and dialogs are
 * made of: one step above the page in either mode.
 */
function paletteFromRoles(roles: M3ColorRoles, accent: Accents, panel: string): PaletteOptions {
  return {
    primary: {
      // Links, focus and text buttons: a clear orange, not the scheme's brown.
      main: accent.orange.text,
      contrastText: roles.onPrimary,
    },
    secondary: {
      main: roles.secondary,
      contrastText: roles.onSecondary,
    },
    error: { main: accent.red.text, contrastText: roles.onError },
    success: { main: accent.green.main },
    info: { main: accent.blue.main },
    warning: { main: accent.yellow.main },
    background: { default: roles.surface, paper: panel },
    text: { primary: roles.onSurface, secondary: roles.onSurfaceVariant },
    divider: roles.outlineVariant,
    m3: roles,
    accent,
  };
}

/** Size, line height and tracking in px, as rem. */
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
      light: {
        palette: paletteFromRoles(tokens.light, accents.light, tokens.light.surfaceContainerLowest),
      },
      dark: {
        palette: paletteFromRoles(tokens.dark, accents.dark, tokens.dark.surfaceContainerLow),
      },
    },
    shape: { borderRadius: m3Shape.small },
    // A compact scale (redesign 2026-12-23): M3's roles, sized for a working
    // tool rather than a phone-first page. Hierarchy comes from weight.
    typography: {
      fontFamily:
        '"Google Sans Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      h1: typeScale(40, 44, 650, -1),
      h2: typeScale(34, 38, 650, -0.8),
      h3: typeScale(30, 34, 650, -0.7),
      h4: typeScale(28, 32, 620, -0.6), // figures
      h5: typeScale(22, 28, 650, -0.4), // page title
      h6: typeScale(17, 24, 620, -0.15), // section title
      subtitle1: typeScale(15, 20, 600, -0.05), // item title
      subtitle2: typeScale(13, 18, 600, 0),
      body1: typeScale(15, 22, 400, 0),
      body2: typeScale(13.5, 20, 400, 0),
      caption: typeScale(12.5, 16, 400, 0),
      button: { ...typeScale(14, 20, 600, 0), textTransform: 'none' },
      overline: { ...typeScale(12, 16, 600, 0), textTransform: 'none' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: { body: { fontVariantNumeric: 'tabular-nums' } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 10, minHeight: 36, paddingInline: 14, whiteSpace: 'nowrap' },
          sizeSmall: { minHeight: 30, paddingInline: 10, fontSize: '0.8125rem' },
          sizeLarge: { minHeight: 44, paddingInline: 20 },
          text: { paddingInline: 10 },
          outlined: ({ theme }) => ({ borderColor: m3(theme).outlineVariant }),
        },
        variants: [
          {
            // The brand orange itself, for the one main action on a page.
            props: { variant: 'contained', color: 'primary' },
            style: ({ theme }) => ({
              backgroundColor: m3(theme).primaryContainer,
              color: m3(theme).onPrimaryContainer,
              '&:hover': {
                backgroundColor: `color-mix(in srgb, ${m3(theme).primaryContainer} 90%, black)`,
              },
            }),
          },
        ],
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: m3Shape.full } },
      },
      MuiPaper: {
        styleOverrides: {
          root: { backgroundImage: 'none' },
          outlined: ({ theme }) => ({
            borderRadius: 14,
            borderColor: m3(theme).outlineVariant,
          }),
        },
      },
      MuiTableContainer: {
        styleOverrides: { root: { borderRadius: 14 } },
      },
      MuiTableCell: {
        styleOverrides: {
          root: ({ theme }) => ({ borderColor: m3(theme).outlineVariant, paddingInline: 16 }),
          head: ({ theme }) => ({
            color: m3(theme).onSurfaceVariant,
            fontSize: '0.8125rem',
            fontWeight: 600,
          }),
        },
      },
      MuiLink: {
        defaultProps: { underline: 'hover' },
        styleOverrides: { root: { fontWeight: 600 } },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: 14,
            borderColor: m3(theme).outlineVariant,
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
        styleOverrides: { paper: { borderRadius: 20 } },
      },
      MuiSnackbar: {
        // Clear of the bottom navigation on phones.
        styleOverrides: {
          root: ({ theme }) => ({ [theme.breakpoints.down('md')]: { bottom: 84 } }),
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { borderRadius: 7, fontWeight: 600 },
          sizeSmall: { height: 22, fontSize: '0.75rem' },
        },
        // Status colours as a tint with readable text, not solid blocks.
        variants: (
          [
            ['success', 'green'],
            ['info', 'blue'],
            ['warning', 'yellow'],
          ] as const
        ).map(([color, name]) => ({
          props: { variant: 'filled' as const, color },
          style: ({ theme }: { theme: Theme }) => {
            const accent = (theme.vars ?? theme).palette.accent[name];
            return { backgroundColor: accent.tint, color: accent.text };
          },
        })),
      },
      MuiCircularProgress: {
        defaultProps: { thickness: 4 },
      },
    },
  });
}
