import type { JSX } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import { visuallyHidden } from './visually-hidden.js';

export interface SpinnerProps {
  /** Accessible label announced to screen readers. */
  label?: string;
  size?: number;
}

/** Indeterminate loading indicator (M3 circular progress). */
export function Spinner({ label = 'Loading', size = 24 }: SpinnerProps): JSX.Element {
  return (
    <Box component="span" role="status" aria-live="polite" sx={{ display: 'inline-flex' }}>
      <CircularProgress size={size} aria-hidden="true" />
      <Box component="span" sx={visuallyHidden}>
        {label}
      </Box>
    </Box>
  );
}
