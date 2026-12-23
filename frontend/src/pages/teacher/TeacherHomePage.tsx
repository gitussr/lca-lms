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
import { EmptyPanel, Greeting, RowList, Section } from '../../components/Panel.js';
import { Spinner } from '../../components/Spinner.js';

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
                    href={c.meetingUrl}
                    label="Open meeting"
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
          <RowList label="My courses">
            {courses.map((c) => (
              <Box
                component="li"
                key={c.id}
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  columnGap: 2,
                  rowGap: 0.5,
                  px: 2,
                  py: 1.25,
                }}
              >
                <Box sx={{ minWidth: 0, flex: '1 1 240px' }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography
                      variant="subtitle1"
                      component="h3"
                      sx={{ overflowWrap: 'anywhere' }}
                    >
                      {c.title}
                    </Typography>
                    <Chip
                      size="small"
                      label={c.status === 'published' ? 'Published' : 'Draft'}
                      color={c.status === 'published' ? 'success' : 'info'}
                    />
                  </Stack>
                  <Typography variant="body2" color="textSecondary" component="div">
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
                </Box>
                <Stack direction="row" spacing={0.5} sx={{ ml: { xs: -1.25, sm: 0 } }}>
                  <Button
                    color="inherit"
                    component={RouterLink}
                    to={`/teacher/courses/${c.id}/content`}
                    aria-label={`Content of ${c.title}`}
                  >
                    Content
                  </Button>
                  <Button
                    color="inherit"
                    component={RouterLink}
                    to={`/teacher/courses/${c.id}/students`}
                    aria-label={`Students of ${c.title}`}
                  >
                    Students
                  </Button>
                  <Button
                    color="inherit"
                    component={RouterLink}
                    to={`/teacher/courses/${c.id}/live-classes`}
                    aria-label={`Live classes of ${c.title}`}
                  >
                    Live classes
                  </Button>
                </Stack>
              </Box>
            ))}
          </RowList>
        )}
      </Section>
    </Stack>
  );
}
