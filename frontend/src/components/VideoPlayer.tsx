import { useState } from 'react';
import type { JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';

/**
 * The browser's own player. Only the video's details load until someone
 * presses play, which matters on a slow or paid connection.
 */
export function VideoPlayer({ src, title }: { src: string; title: string }): JSX.Element {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => setFailed(false)}>
            Try again
          </Button>
        }
      >
        This video can’t be played. Check your connection, or try another browser.
      </Alert>
    );
  }
  return (
    <Box
      component="video"
      controls
      controlsList="nodownload"
      playsInline
      preload="metadata"
      src={src}
      aria-label={`Video: ${title}`}
      onError={() => setFailed(true)}
      sx={{
        display: 'block',
        width: '100%',
        maxHeight: '70vh',
        aspectRatio: '16 / 9',
        bgcolor: 'common.black',
        borderRadius: 2,
      }}
    />
  );
}
