import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { teacherDashboardApi, type TeacherDashboard } from '../../api/dashboards.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { LiveClassCard, LiveClassList, MeetingButton } from '../../components/LiveClassCard.js';
import { isOnNow } from '../../components/live-class-time.js';
import { EmptyPanel, Greeting, Section } from '../../components/Panel.js';
import { Spinner } from '../../components/Spinner.js';
import { Tile, TileGrid } from '../../components/Tile.js';
import { accentAt } from '../../theme/accents.js';

/**
 * Teacher dashboard (F-1103): the courses the teacher is assigned to, each
 * with its number of active students and links to its content and class list.
 * The next live classes come first when there are any (F-801). The server
 * scopes both lists, so this page never filters. Progress (Epic 10) gets its
 * section when the dashboard has something to put in it.
 */
export function TeacherHomePage(): JSX.Element {
  const { user } = useAuth();
  const [data, setData] = useState<TeacherDashboard | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    teacherDashboardApi
      .get(controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [reload]);

  const courses = data?.courses ?? null;

  return (
    <Stack spacing={3}>
      <Greeting fullName={user?.fullName} />

      {data && data.upcomingLiveClasses.length > 0 ? (
        <Section title="Upcoming live classes">
          <LiveClassList label="Upcoming live classes">
            {data.upcomingLiveClasses.map((c) => (
              <LiveClassCard
                key={c.id}
                liveClass={c}
                highlight={isOnNow(c)}
                about={c.course.title}
                actions={
                  <MeetingButton
                    meetingUrl={c.meetingUrl}
                    callPath={`/teacher/courses/${c.course.id}/live-classes/${c.id}/call`}
                    label={c.inApp ? 'Join class' : 'Open meeting'}
                    title={c.title}
                    prominent={isOnNow(c)}
                  />
                }
              />
            ))}
          </LiveClassList>
        </Section>
      ) : null}

      <Section title="Your courses">
        {error ? (
          <ErrorState
            error={error}
            title="Could not load your courses"
            onRetry={() => setReload((n) => n + 1)}
          />
        ) : courses === null ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <Spinner label="Loading your courses" />
          </Box>
        ) : courses.length === 0 ? (
          <EmptyPanel
            title="You are not assigned to any courses yet."
            hint="Your courses appear here once an administrator assigns you."
          />
        ) : (
          <TileGrid label="My courses" minWidth={290}>
            {courses.map((c, i) => (
              <Tile key={c.id} accent={accentAt(i)}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}
                >
                  <Typography variant="h5" component="h3" sx={{ overflowWrap: 'anywhere' }}>
                    {c.title}
                  </Typography>
                  <Chip
                    size="small"
                    label={c.status === 'published' ? 'Published' : 'Draft'}
                    sx={{ mt: 0.5, bgcolor: 'background.paper', color: 'inherit' }}
                  />
                </Stack>
                <Typography variant="body2" component="div" sx={{ mt: 0.5 }}>
                  <span>
                    {c.activeStudents.toLocaleString()} active{' '}
                    {c.activeStudents === 1 ? 'student' : 'students'}
                  </span>
                  {c.isPrimary ? (
                    <>
                      {' · '}
                      <span>Primary teacher</span>
                    </>
                  ) : null}
                </Typography>
                <Stack direction="row" sx={{ mt: 'auto', pt: 1.5, ml: -1.25, mb: -0.75 }}>
                  {(
                    [
                      ['Content', 'content'],
                      ['Students', 'students'],
                      ['Live classes', 'live-classes'],
                    ] as const
                  ).map(([text, path]) => (
                    <Button
                      key={path}
                      color="inherit"
                      component={RouterLink}
                      to={`/teacher/courses/${c.id}/${path}`}
                      aria-label={`${text} of ${c.title}`}
                    >
                      {text}
                    </Button>
                  ))}
                </Stack>
              </Tile>
            ))}
          </TileGrid>
        )}
      </Section>
    </Stack>
  );
}
