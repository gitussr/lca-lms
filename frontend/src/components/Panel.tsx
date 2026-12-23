import { useId } from 'react';
import type { JSX, ReactNode } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

/** A titled part of a page: the title and an optional action sit above the content. */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const id = useId();
  return (
    <Box component="section" aria-labelledby={id}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 2, mb: 1, minHeight: 28 }}
      >
        <Typography variant="h6" component="h2" id={id}>
          {title}
        </Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** One panel holding a list whose rows are separated by hairlines. */
export function RowList({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <Paper
      variant="outlined"
      component="ul"
      aria-label={label}
      sx={{
        listStyle: 'none',
        m: 0,
        p: 0,
        overflow: 'hidden',
        '& > li + li': { borderTop: 1, borderColor: 'divider' },
      }}
    >
      {children}
    </Paper>
  );
}

/** What a list says while it has nothing in it. */
export function EmptyPanel({ title, hint }: { title: string; hint?: string }): JSX.Element {
  return (
    <Paper variant="outlined" sx={{ px: 2.5, py: 3 }}>
      <Typography variant="subtitle1" component="p">
        {title}
      </Typography>
      {hint ? (
        <Typography variant="body2" color="textSecondary" sx={{ mt: 0.25 }}>
          {hint}
        </Typography>
      ) : null}
    </Paper>
  );
}

/** The heading of a home page: a greeting and today's date. */
export function Greeting({ fullName }: { fullName: string | undefined }): JSX.Element {
  const firstName = fullName?.split(' ')[0];
  return (
    <Box>
      <Typography variant="h5" component="h1">
        {firstName ? `Welcome, ${firstName}` : 'Welcome'}
      </Typography>
      <Typography variant="body2" color="textSecondary">
        {new Date().toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })}
      </Typography>
    </Box>
  );
}
