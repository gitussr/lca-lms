import type { JSX, ReactNode } from 'react';
import Box from '@mui/material/Box';
import type { AccentName } from '../theme/accents.js';

/** A list of coloured tiles that fills the width. */
export function TileGrid({
  label,
  minWidth = 260,
  stretch = false,
  children,
}: {
  label: string;
  minWidth?: number;
  /** Let a short list fill the row, instead of keeping tiles at their usual width. */
  stretch?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <Box
      component="ul"
      aria-label={label}
      sx={{
        listStyle: 'none',
        m: 0,
        p: 0,
        display: 'grid',
        gap: 1.5,
        gridTemplateColumns: `repeat(${stretch ? 'auto-fit' : 'auto-fill'}, minmax(min(100%, ${minWidth}px), 1fr))`,
      }}
    >
      {children}
    </Box>
  );
}

/**
 * One coloured tile; everything in it takes the colour's text shade. `link`:
 * a link inside covers the whole tile (see `tileLink`), so it reacts to hover.
 */
export function Tile({
  accent,
  link = false,
  children,
}: {
  accent: AccentName;
  link?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <Box
      component="li"
      sx={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        p: 2,
        borderRadius: '14px',
        bgcolor: `accent.${accent}.tint`,
        color: `accent.${accent}.text`,
        ...(link
          ? {
              '& .tile-arrow': { transition: 'transform 150ms' },
              '&:hover .tile-arrow': { transform: 'translateX(4px)' },
              '&:focus-within': { outline: '2px solid', outlineOffset: 2 },
              '@media (prefers-reduced-motion: reduce)': {
                '& .tile-arrow': { transition: 'none' },
              },
            }
          : {}),
      }}
    >
      {children}
    </Box>
  );
}

/** For the link in a `link` tile: makes the whole tile clickable. */
export const tileLink = {
  outline: 'none',
  '&::after': { content: '""', position: 'absolute', inset: 0 },
} as const;
