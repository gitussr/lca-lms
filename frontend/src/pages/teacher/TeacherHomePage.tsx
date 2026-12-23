import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { teacherDashboardApi, type TeacherDashboard } from '../../api/dashboards.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { LiveClassCard, LiveClassList, MeetingButton } from '../../components/LiveClassCard.js';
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
  const firstName = user?.fullName.split(' ')[0];

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5" component="h1">
          {firstName ? `Welcome, ${firstName}` : 'Welcome'}
        </Typography>
      </Box>

      {data && data.upcomingLiveClasses.length > 0 ? (
        <Box component="section">
          <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
            Upcoming live classes
          </Typography>
          <LiveClassList label="Upcoming live classes">
            {data.upcomingLiveClasses.map((c) => (
              <LiveClassCard
                key={c.id}
                liveClass={c}
                about={c.course.title}
                actions={<MeetingButton href={c.meetingUrl} label="Open meeting" title={c.title} />}
              />
            ))}
          </LiveClassList>
        </Box>
      ) : null}

      <Typography variant="h6" component="h2">
        Your courses
      </Typography>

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
        <Card variant="outlined">
          <CardContent sx={{ p: 4 }}>
            <Typography>You are not assigned to any courses yet.</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Your courses appear here once an administrator assigns you.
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
            <Card
              component="li"
              key={c.id}
              variant="outlined"
              sx={{ display: 'flex', flexDirection: 'column' }}
            >
              <CardContent sx={{ p: 3, pb: 1, flexGrow: 1 }}>
                <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
                  {c.title}
                </Typography>
                <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                  {c.activeStudents.toLocaleString()} active{' '}
                  {c.activeStudents === 1 ? 'student' : 'students'}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                  <Chip
                    size="small"
                    label={c.status === 'published' ? 'Published' : 'Draft'}
                    color={c.status === 'published' ? 'success' : 'info'}
                  />
                  {c.isPrimary ? <Chip size="small" label="Primary teacher" /> : null}
                </Stack>
              </CardContent>
              <CardActions sx={{ px: 2, pb: 2 }}>
                <Button
                  component={RouterLink}
                  to={`/teacher/courses/${c.id}/content`}
                  aria-label={`Content of ${c.title}`}
                >
                  Content
                </Button>
                <Button
                  component={RouterLink}
                  to={`/teacher/courses/${c.id}/students`}
                  aria-label={`Students of ${c.title}`}
                >
                  Students
                </Button>
                <Button
                  component={RouterLink}
                  to={`/teacher/courses/${c.id}/live-classes`}
                  aria-label={`Live classes of ${c.title}`}
                >
                  Live classes
                </Button>
              </CardActions>
            </Card>
          ))}
        </Box>
      )}
    </Stack>
  );
}
