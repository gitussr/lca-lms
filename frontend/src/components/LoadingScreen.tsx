import type { JSX } from 'react';
import Typography from '@mui/material/Typography';
import { CenteredScreen } from './CenteredScreen.js';
import { Spinner } from './Spinner.js';

export interface LoadingScreenProps {
  message?: string;
}

/** Full-viewport loading state — used while the session resolves and for route-level suspense. */
export function LoadingScreen({ message = 'Loading…' }: LoadingScreenProps): JSX.Element {
  return (
    <CenteredScreen>
      <Spinner size={40} />
      <Typography color="text.secondary" aria-hidden="true">
        {message}
      </Typography>
    </CenteredScreen>
  );
}
