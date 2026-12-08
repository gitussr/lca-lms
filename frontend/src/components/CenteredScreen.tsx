import type { JSX, ReactNode } from 'react';
import Box from '@mui/material/Box';

/** Full-viewport, centred column — login, loading, not-found and crash screens. */
export function CenteredScreen({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        p: 2,
        bgcolor: 'm3.surfaceContainerLow',
      }}
    >
      {children}
    </Box>
  );
}
