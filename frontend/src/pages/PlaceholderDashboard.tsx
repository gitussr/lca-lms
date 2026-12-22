import type { JSX } from 'react';
import Typography from '@mui/material/Typography';

export interface PlaceholderDashboardProps {
  area: string;
}

/**
 * Stand-in landing page for a role area without a real dashboard yet: only the
 * teacher's (F-1103) is left.
 */
export function PlaceholderDashboard({ area }: PlaceholderDashboardProps): JSX.Element {
  return (
    <section>
      <Typography variant="h5" component="h1">
        {area} dashboard
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        This area is scaffolded but has no features yet. Screens will be added here as the backlog
        progresses.
      </Typography>
    </section>
  );
}
