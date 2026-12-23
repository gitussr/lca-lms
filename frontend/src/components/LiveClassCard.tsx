import type { JSX, ReactNode } from 'react';
import Chip from '@mui/material/Chip';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { formatClassTime, isOnNow } from './live-class-time.js';

/** Opens the meeting in a new tab, without telling the meeting service where it came from. */
export function MeetingButton({
  href,
  label,
  title,
}: {
  href: string;
  label: string;
  title: string;
}): JSX.Element {
  return (
    <Button
      variant="contained"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label}: ${title} (opens in a new tab)`}
    >
      {label}
    </Button>
  );
}

export interface LiveClassCardProps {
  liveClass: {
    title: string;
    startsAt: string;
    endsAt: string;
    status: 'scheduled' | 'cancelled';
    hostName: string | null;
  };
  /** The course, the lesson: whatever tells this reader what the class is about. */
  about?: ReactNode;
  actions?: ReactNode;
}

/** One live class in a list (Epic 8): what, when, its state, and what can be done. */
export function LiveClassCard({ liveClass: c, about, actions }: LiveClassCardProps): JSX.Element {
  const cancelled = c.status === 'cancelled';
  return (
    <Paper
      component="li"
      variant="outlined"
      sx={{
        p: 2.5,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 2,
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <Box sx={{ minWidth: 0, flex: '1 1 260px' }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography
            variant="subtitle1"
            component="h3"
            sx={{
              overflowWrap: 'anywhere',
              textDecoration: cancelled ? 'line-through' : undefined,
            }}
          >
            {c.title}
          </Typography>
          {cancelled ? (
            <Chip size="small" variant="outlined" label="Cancelled" />
          ) : isOnNow(c) ? (
            <Chip size="small" color="success" label="On now" />
          ) : null}
        </Stack>
        <Typography variant="body2">{formatClassTime(c.startsAt, c.endsAt)}</Typography>
        {about || c.hostName ? (
          <Typography variant="body2" color="text.secondary" component="div">
            {about}
            {about && c.hostName ? ' · ' : null}
            {c.hostName ? `with ${c.hostName}` : null}
          </Typography>
        ) : null}
      </Box>
      {actions ? (
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          {actions}
        </Stack>
      ) : null}
    </Paper>
  );
}

/** The list around the cards. */
export function LiveClassList({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <Stack component="ul" aria-label={label} spacing={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {children}
    </Stack>
  );
}
