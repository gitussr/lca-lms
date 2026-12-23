import type { JSX } from 'react';
import Box from '@mui/material/Box';

/** "LCA LMS" set in type, ending in a terminal cursor in the brand orange. */
export function Wordmark({ size = 18 }: { size?: number }): JSX.Element {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'baseline',
        fontSize: size,
        fontWeight: 750,
        lineHeight: 1,
        letterSpacing: '-0.03em',
        whiteSpace: 'nowrap',
      }}
    >
      LCA LMS
      <Box
        component="span"
        aria-hidden="true"
        sx={{ width: '0.46em', height: '0.72em', ml: '0.16em', bgcolor: 'm3.primaryContainer' }}
      />
    </Box>
  );
}
