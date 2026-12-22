import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import {
  adminDashboardApi,
  type AdminDashboard,
  type RecentActivity,
} from '../../api/dashboards.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const COUNTS: { key: keyof AdminDashboard['counts']; label: string; to?: string }[] = [
  { key: 'students', label: 'Students', to: '/admin/students' },
  { key: 'teachers', label: 'Teachers', to: '/admin/teachers' },
  { key: 'courses', label: 'Courses', to: '/admin/courses' },
  // Enrollments are listed per course, so there is no page to link to.
  { key: 'activeEnrollments', label: 'Active enrollments' },
];

const ACTIVITY_LABEL: Record<RecentActivity['type'], Record<RecentActivity['action'], string>> = {
  student: { created: 'Student added', updated: 'Student updated' },
  teacher: { created: 'Teacher added', updated: 'Teacher updated' },
  course: { created: 'Course created', updated: 'Course updated' },
  enrollment: { created: 'Student enrolled', updated: 'Enrollment updated' },
};

/**
 * Admin dashboard (F-1102): totals and the latest changes. Archived accounts
 * and courses are in neither. Shows what changed, not who did it (F-1201).
 */
export function AdminHomePage(): JSX.Element {
  const { user } = useAuth();
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    adminDashboardApi
      .get(controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [reload]);

  const firstName = user?.fullName.split(' ')[0];

  return (
    <Stack spacing={3}>
      <Typography variant="h5" component="h1">
        {firstName ? `Welcome, ${firstName}` : 'Welcome'}
      </Typography>

      {error ? (
        <ErrorState
          error={error}
          title="Could not load the dashboard"
          onRetry={() => setReload((n) => n + 1)}
        />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading the dashboard" />
        </Box>
      ) : (
        <>
          <Box
            component="ul"
            aria-label="Totals"
            sx={{
              listStyle: 'none',
              m: 0,
              p: 0,
              display: 'grid',
              gap: 2,
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
            }}
          >
            {COUNTS.map(({ key, label, to }) => (
              <Card component="li" key={key} variant="outlined">
                <CardContent sx={{ p: 3, '&:last-child': { pb: 3 } }}>
                  <Typography variant="h4" component="p">
                    {data.counts[key].toLocaleString()}
                  </Typography>
                  {to ? (
                    <Link component={RouterLink} to={to}>
                      {label}
                    </Link>
                  ) : (
                    <Typography color="text.secondary">{label}</Typography>
                  )}
                </CardContent>
              </Card>
            ))}
          </Box>

          <Card variant="outlined" component="section" aria-labelledby="recent-activity">
            <CardContent sx={{ p: 3, '&:last-child': { pb: 3 } }}>
              <Typography variant="h6" component="h2" id="recent-activity">
                Recent activity
              </Typography>
              {data.recentActivity.length === 0 ? (
                <Typography color="text.secondary" sx={{ mt: 1 }}>
                  Nothing yet. Students, teachers, courses and enrollments appear here as you add
                  them.
                </Typography>
              ) : (
                <Box
                  component="ul"
                  aria-labelledby="recent-activity"
                  sx={{ listStyle: 'none', m: 0, p: 0, mt: 1 }}
                >
                  {data.recentActivity.map((a) => (
                    <Box
                      component="li"
                      key={`${a.type}-${a.id}`}
                      sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        columnGap: 2,
                        py: 1.5,
                        '& + &': { borderTop: 1, borderColor: 'divider' },
                      }}
                    >
                      <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        <Typography>
                          {a.course ? `${a.name} in ${a.course.title}` : a.name}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {ACTIVITY_LABEL[a.type][a.action]}
                        </Typography>
                      </Box>
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        component="time"
                        dateTime={a.at}
                      >
                        {formatDateTime(a.at)}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </Stack>
  );
}
