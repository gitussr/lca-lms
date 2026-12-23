import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { myDashboardApi, type StudentDashboard } from '../api/enrollments.js';
import { useAuth } from '../auth/useAuth.js';
import { ErrorState } from '../components/ErrorState.js';
import { ChevronRightIcon } from '../components/icons.js';
import { EmptyPanel, Greeting, RowList, Section } from '../components/Panel.js';
import { Spinner } from '../components/Spinner.js';
import { StudentLiveClassList, useLiveClassRefresh } from '../components/StudentLiveClasses.js';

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

  return (
    <Stack spacing={3}>
      <Greeting fullName={user?.fullName} />

      {liveClasses && liveClasses.length > 0 ? (
        <Section
          title="Upcoming live classes"
          action={
            <Link component={RouterLink} to="/live-classes" variant="body2">
              See all
            </Link>
          }
        >
          <StudentLiveClassList liveClasses={liveClasses} />
        </Section>
      ) : null}

      <Section title="Your courses">
        {/* A failed background refresh keeps what is already there. */}
        {error && data === null ? (
          <ErrorState error={error} title="Could not load your courses" onRetry={refresh} />
        ) : courses === null ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <Spinner label="Loading your courses" />
          </Box>
        ) : courses.length === 0 ? (
          <EmptyPanel
            title="You are not enrolled in any courses yet."
            hint="Your courses appear here once an administrator enrolls you."
          />
        ) : (
          <RowList label="My courses">
            {courses.map((c) => (
              <Box
                component="li"
                key={c.id}
                sx={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 2,
                  px: 2,
                  py: 1.5,
                  '&:hover': { bgcolor: 'action.hover' },
                }}
              >
                <Box
                  sx={{
                    minWidth: 0,
                    flex: 1,
                    display: 'flex',
                    flexDirection: { xs: 'column', sm: 'row' },
                    alignItems: { sm: 'center' },
                    columnGap: 2,
                  }}
                >
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography
                      variant="subtitle1"
                      component="h3"
                      sx={{ overflowWrap: 'anywhere' }}
                    >
                      {/* The link covers the whole row. */}
                      <Link
                        component={RouterLink}
                        to={`/courses/${c.id}`}
                        color="inherit"
                        underline="none"
                        sx={{ '&::after': { content: '""', position: 'absolute', inset: 0 } }}
                      >
                        {c.title}
                      </Link>
                    </Typography>
                    {c.description ? (
                      <Typography
                        variant="body2"
                        color="textSecondary"
                        sx={{
                          display: '-webkit-box',
                          WebkitBoxOrient: 'vertical',
                          WebkitLineClamp: 2,
                          overflow: 'hidden',
                          maxWidth: '70ch',
                        }}
                      >
                        {c.description}
                      </Typography>
                    ) : null}
                  </Box>
                  {c.teacherName ? (
                    <Typography variant="body2" color="textSecondary" sx={{ flex: 'none' }}>
                      with {c.teacherName}
                    </Typography>
                  ) : null}
                </Box>
                <ChevronRightIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
              </Box>
            ))}
          </RowList>
        )}
      </Section>
    </Stack>
  );
}
