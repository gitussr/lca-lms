import type { JSX } from 'react';
import Typography from '@mui/material/Typography';

export interface PlaceholderDashboardProps {
  area: string;
}

/**
 * Stand-in landing page for each role area. Real dashboards arrive in
 * F-1101 / F-1102 / F-1103; this exists so every route in the skeleton
 * renders something and the layout shells are visible.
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
