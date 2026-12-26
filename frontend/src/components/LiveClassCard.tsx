import type { JSX, ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { formatDay, formatTimeRange, isOnNow } from './live-class-time.js';
import { RowList } from './Panel.js';
import { visuallyHidden } from './visually-hidden.js';

/**
 * Goes to the class. An outside meeting opens in a new tab, without telling
 * that service where the visitor came from.
 */
export function MeetingButton({
  meetingUrl,
  callPath,
  label,
  title,
  prominent = false,
}: {
  /** The outside meeting, or null for a class held in the LMS. */
  meetingUrl: string | null;
  /** This app's page for a class held in the LMS. */
  callPath: string;
  label: string;
  title: string;
  /** Filled: for a class to go to now. */
  prominent?: boolean;
}): JSX.Element {
  const look = {
    variant: prominent ? 'contained' : 'outlined',
    color: prominent ? 'primary' : 'inherit',
  } as const;
  if (meetingUrl === null) {
    return (
      <Button {...look} component={RouterLink} to={callPath} aria-label={`${label}: ${title}`}>
        {label}
      </Button>
    );
  }
  return (
    <Button
      {...look}
      href={meetingUrl}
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
  /** Fill the row with the live-class colour: this is the class to go to now. */
  highlight?: boolean;
  /** The course, the lesson: whatever tells this reader what the class is about. */
  about?: ReactNode;
  actions?: ReactNode;
}

/**
 * One live class in a list (Epic 8), like a line in a diary: the day, what
 * and when, its state, and what can be done.
 */
export function LiveClassCard({
  liveClass: c,
  highlight = false,
  about,
  actions,
}: LiveClassCardProps): JSX.Element {
  const cancelled = c.status === 'cancelled';
  const day = formatDay(c.startsAt);
  const secondary = highlight ? 'inherit' : 'textSecondary';
  return (
    <Box
      component="li"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 2,
        rowGap: 1,
        px: 2,
        py: 1.25,
        ...(highlight
          ? {
              bgcolor: 'accent.orange.tint',
              color: 'accent.orange.text',
              '& a:not([class*="MuiButton"])': { color: 'inherit', textDecoration: 'underline' },
            }
          : {}),
      }}
    >
      <Box aria-hidden="true" sx={{ width: 36, textAlign: 'center', flex: 'none' }}>
        <Typography variant="caption" component="div" color={secondary}>
          {day.month}
        </Typography>
        <Typography component="div" sx={{ fontSize: 20, lineHeight: '24px', fontWeight: 650 }}>
          {day.date}
        </Typography>
      </Box>
      <Box sx={{ minWidth: 0, flex: '1 1 200px' }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography
            variant="subtitle1"
            component="h3"
            sx={{
              overflowWrap: 'anywhere',
              ...(cancelled ? { textDecoration: 'line-through', color: 'text.secondary' } : {}),
            }}
          >
            {c.title}
          </Typography>
          {cancelled ? (
            <Chip size="small" variant="outlined" label="Cancelled" />
          ) : isOnNow(c) ? (
            <Chip
              size="small"
              label="On now"
              sx={{ bgcolor: 'accent.orange.text', color: 'background.paper' }}
            />
          ) : null}
        </Stack>
        <Typography variant="body2" color={secondary} component="div">
          <Box component="span" sx={visuallyHidden}>
            {day.full},{' '}
          </Box>
          <span aria-hidden="true">{day.weekday} </span>
          {formatTimeRange(c.startsAt, c.endsAt)}
          {about ? <> · {about}</> : null}
          {c.hostName ? <> · with {c.hostName}</> : null}
        </Typography>
      </Box>
      {actions ? (
        <Stack
          direction="row"
          spacing={0.5}
          // Wrapped below on phones, it lines up with the text.
          sx={{ flexWrap: 'wrap', alignItems: 'center', ml: { xs: 6.5, sm: 0 } }}
        >
          {actions}
        </Stack>
      ) : null}
    </Box>
  );
}

/** The panel around the classes. */
export const LiveClassList = RowList;
