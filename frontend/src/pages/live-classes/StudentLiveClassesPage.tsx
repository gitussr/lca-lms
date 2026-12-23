import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { myLiveClassesApi, type StudentLiveClass } from '../../api/live-classes.js';
import { ErrorState } from '../../components/ErrorState.js';
import { localTimeZone } from '../../components/live-class-time.js';
import { Spinner } from '../../components/Spinner.js';
import { StudentLiveClassList, useLiveClassRefresh } from '../../components/StudentLiveClasses.js';

/** Every upcoming live class in the student's courses (F-803). */
export function StudentLiveClassesPage(): JSX.Element {
  const [liveClasses, setLiveClasses] = useState<StudentLiveClass[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    myLiveClassesApi
      .list(controller.signal)
      .then((list) => {
        setLiveClasses(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [reload]);
  useLiveClassRefresh(liveClasses, refresh);

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5" component="h1">
          Live classes
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
          Times are in your time zone ({localTimeZone()}).
        </Typography>
      </Box>

      {/* A failed background refresh keeps the list that is already there. */}
      {error && liveClasses === null ? (
        <ErrorState error={error} title="Could not load your live classes" onRetry={refresh} />
      ) : liveClasses === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading live classes" />
        </Box>
      ) : liveClasses.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 4 }}>
          <Typography>No live classes are planned right now.</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            They appear here when your teacher schedules one.
          </Typography>
        </Paper>
      ) : (
        <StudentLiveClassList liveClasses={liveClasses} />
      )}
    </Stack>
  );
}
