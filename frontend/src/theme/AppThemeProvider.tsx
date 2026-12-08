import type { JSX, ReactNode } from 'react';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { createLcaTheme } from './theme.js';

const theme = createLcaTheme();

/** Applies the Material 3 theme (light/dark from the OS) and MUI's CSS baseline to the app. */
export function AppThemeProvider({ children }: { children: ReactNode }): JSX.Element {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}
