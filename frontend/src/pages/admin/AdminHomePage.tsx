import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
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
import {
  ArrowIcon,
  CourseIcon,
  EnrollIcon,
  StudentsIcon,
  TeacherIcon,
} from '../../components/icons.js';
import { EmptyPanel, Greeting, RowList, Section } from '../../components/Panel.js';
import { Spinner } from '../../components/Spinner.js';
import { Tile, TileGrid, tileLink } from '../../components/Tile.js';
import { KIND_ACCENT } from '../../theme/accents.js';

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "5 min. ago", "yesterday"; the date itself after a week. */
function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });
  if (minutes > -1) return relative.format(0, 'second');
  if (minutes > -60) return relative.format(minutes, 'minute');
  if (minutes > -24 * 60) return relative.format(Math.round(minutes / 60), 'hour');
  if (minutes > -7 * 24 * 60) return relative.format(Math.round(minutes / 1440), 'day');
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

const ACTIVITY_ICON = {
  student: StudentsIcon,
  teacher: TeacherIcon,
  course: CourseIcon,
  enrollment: EnrollIcon,
} as const;

const COUNTS: {
  key: keyof AdminDashboard['counts'];
  label: string;
  kind: 'student' | 'teacher' | 'course' | 'enrollment';
  to?: string;
}[] = [
  { key: 'students', kind: 'student', label: 'Students', to: '/admin/students' },
  { key: 'teachers', kind: 'teacher', label: 'Teachers', to: '/admin/teachers' },
  { key: 'courses', kind: 'course', label: 'Courses', to: '/admin/courses' },
  // Enrollments are listed per course, so there is no page to link to.
  { key: 'activeEnrollments', kind: 'enrollment', label: 'Active enrollments' },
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

  return (
    <Stack spacing={3}>
      <Greeting fullName={user?.fullName} />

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
          <TileGrid label="Totals" minWidth={150} stretch>
            {COUNTS.map(({ key, label, to, kind }) => (
              <Tile key={key} accent={KIND_ACCENT[kind]} link={to !== undefined}>
                <Typography
                  component="p"
                  sx={{
                    fontSize: 40,
                    lineHeight: '44px',
                    fontWeight: 750,
                    letterSpacing: '-0.03em',
                  }}
                >
                  {data.counts[key].toLocaleString()}
                </Typography>
                <Stack
                  direction="row"
                  sx={{ alignItems: 'center', justifyContent: 'space-between', mt: 0.5 }}
                >
                  {to ? (
                    <>
                      <Link
                        component={RouterLink}
                        to={to}
                        variant="subtitle1"
                        color="inherit"
                        underline="none"
                        sx={tileLink}
                      >
                        {label}
                      </Link>
                      <ArrowIcon className="tile-arrow" sx={{ fontSize: 20 }} />
                    </>
                  ) : (
                    <Typography variant="subtitle1" component="span">
                      {label}
                    </Typography>
                  )}
                </Stack>
              </Tile>
            ))}
          </TileGrid>

          <Section title="Recent activity">
            {data.recentActivity.length === 0 ? (
              <EmptyPanel
                title="Nothing yet"
                hint="Students, teachers, courses and enrollments appear here as you add them."
              />
            ) : (
              <RowList label="Recent activity">
                {data.recentActivity.map((a) => {
                  const Icon = ACTIVITY_ICON[a.type];
                  return (
                    <Box
                      component="li"
                      key={`${a.type}-${a.id}`}
                      sx={{
                        display: 'grid',
                        // Phones: the label goes under the name.
                        gridTemplateColumns: {
                          xs: '28px minmax(0, 1fr) auto',
                          sm: '28px minmax(0, 1fr) 160px 96px',
                        },
                        alignItems: 'center',
                        columnGap: 1.5,
                        px: 2,
                        py: 0.875,
                      }}
                    >
                      <Box
                        sx={{
                          display: 'grid',
                          placeItems: 'center',
                          height: 28,
                          borderRadius: '8px',
                          bgcolor: `accent.${KIND_ACCENT[a.type]}.tint`,
                          color: `accent.${KIND_ACCENT[a.type]}.main`,
                        }}
                      >
                        <Icon sx={{ fontSize: 18 }} />
                      </Box>
                      <Typography sx={{ fontWeight: 550, overflowWrap: 'anywhere' }}>
                        {a.course ? `${a.name} in ${a.course.title}` : a.name}
                      </Typography>
                      <Typography
                        variant="body2"
                        color="textSecondary"
                        sx={{ gridColumn: { xs: 2, sm: 'auto' }, gridRow: { xs: 2, sm: 'auto' } }}
                      >
                        {ACTIVITY_LABEL[a.type][a.action]}
                      </Typography>
                      <Typography
                        variant="body2"
                        color="textSecondary"
                        component="time"
                        dateTime={a.at}
                        title={formatDateTime(a.at)}
                        sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                      >
                        {timeAgo(a.at)}
                      </Typography>
                    </Box>
                  );
                })}
              </RowList>
            )}
          </Section>
        </>
      )}
    </Stack>
  );
}
