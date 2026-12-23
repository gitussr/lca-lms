import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { myDashboardApi, type StudentDashboard } from '../api/enrollments.js';
import { useAuth } from '../auth/useAuth.js';
import { ErrorState } from '../components/ErrorState.js';
import { Spinner } from '../components/Spinner.js';
import { StudentLiveClassList, useLiveClassRefresh } from '../components/StudentLiveClasses.js';

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/**
 * Student dashboard (F-1101): the student's courses. The server lists exactly the
 * courses the student may open — an active enrollment in a published course —
 * so this page never filters. Each opens its syllabus (F-604).
 * The next live classes (F-803) come first when there are any. "Continue
 * learning" (F-1003) gets its section when the dashboard has something to put
 * in it.
 */
export function StudentHomePage(): JSX.Element {
  const { user } = useAuth();
  const [data, setData] = useState<StudentDashboard | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    myDashboardApi
      .get(controller.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [reload]);

  const liveClasses = data?.upcomingLiveClasses ?? null;
  useLiveClassRefresh(liveClasses, refresh);

  const courses = data?.courses ?? null;
  const firstName = user?.fullName.split(' ')[0];

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5" component="h1">
          {firstName ? `Welcome, ${firstName}` : 'Welcome'}
        </Typography>
      </Box>

      {liveClasses && liveClasses.length > 0 ? (
        <Box component="section">
          <Stack
            direction="row"
            sx={{ alignItems: 'baseline', justifyContent: 'space-between', mb: 1.5 }}
          >
            <Typography variant="h6" component="h2">
              Upcoming live classes
            </Typography>
            <Link component={RouterLink} to="/live-classes">
              See all
            </Link>
          </Stack>
          <StudentLiveClassList liveClasses={liveClasses} />
        </Box>
      ) : null}

      <Typography variant="h6" component="h2">
        Your courses
      </Typography>

      {/* A failed background refresh keeps what is already there. */}
      {error && data === null ? (
        <ErrorState error={error} title="Could not load your courses" onRetry={refresh} />
      ) : courses === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading your courses" />
        </Box>
      ) : courses.length === 0 ? (
        <Card variant="outlined">
          <CardContent sx={{ p: 4 }}>
            <Typography>You are not enrolled in any courses yet.</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Your courses appear here once an administrator enrolls you.
            </Typography>
          </CardContent>
        </Card>
      ) : (
        <Box
          component="ul"
          aria-label="My courses"
          sx={{
            listStyle: 'none',
            m: 0,
            p: 0,
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
          }}
        >
          {courses.map((c) => (
            <Card component="li" key={c.id} variant="outlined">
              <CardContent sx={{ p: 3, '&:last-child': { pb: 3 } }}>
                <Typography variant="h6" component="h2">
                  <Link component={RouterLink} to={`/courses/${c.id}`}>
                    {c.title}
                  </Link>
                </Typography>
                {c.teacherName ? (
                  <Typography variant="body2" color="text.secondary">
                    with {c.teacherName}
                  </Typography>
                ) : null}
                {c.description ? <Typography sx={{ mt: 1.5 }}>{c.description}</Typography> : null}
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
                  Enrolled {formatDate(c.enrolledAt)}
                </Typography>
              </CardContent>
            </Card>
          ))}
        </Box>
      )}
    </Stack>
  );
}
