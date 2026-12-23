import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import type { FormEvent, JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ApiError } from '../api/client.js';
import type { CourseStatus } from '../api/courses.js';
import {
  profileApi,
  type AssignedCourse,
  type OwnProfile,
  type OwnProfileChanges,
} from '../api/profile.js';
import { useAuth } from '../auth/useAuth.js';
import { ErrorState } from '../components/ErrorState.js';
import { EmptyPanel, RowList, Section } from '../components/Panel.js';
import { Spinner } from '../components/Spinner.js';

type Field = 'fullName' | 'phone';

function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1) + '.';
}

const STATUS_LABEL: Record<Exclude<CourseStatus, 'archived'>, string> = {
  draft: 'Draft',
  published: 'Published',
};

/** F-204: the courses a teacher is assigned to. Read-only. */
function AssignedCourses({ courses }: { courses: AssignedCourse[] }): JSX.Element {
  return (
    <Section title="My courses">
      {courses.length === 0 ? (
        <EmptyPanel
          title="You are not assigned to any courses yet."
          hint="An administrator assigns courses to teachers."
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
                columnGap: 1,
                px: 2,
                py: 1,
              }}
            >
              <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
                <Typography variant="subtitle1" component="p" sx={{ overflowWrap: 'anywhere' }}>
                  {c.title}
                </Typography>
                {c.isPrimary ? (
                  <Typography variant="body2" color="textSecondary">
                    Primary teacher
                  </Typography>
                ) : null}
              </Box>
              {c.status !== 'archived' ? (
                <>
                  <Chip
                    size="small"
                    label={STATUS_LABEL[c.status]}
                    color={c.status === 'published' ? 'success' : 'info'}
                  />
                  <Button
                    size="small"
                    color="inherit"
                    component={RouterLink}
                    to={`/teacher/courses/${c.id}/content`}
                    aria-label={`Content of ${c.title}`}
                  >
                    Content
                  </Button>
                  <Button
                    size="small"
                    color="inherit"
                    component={RouterLink}
                    to={`/teacher/courses/${c.id}/students`}
                    aria-label={`Students of ${c.title}`}
                  >
                    Students
                  </Button>
                </>
              ) : null}
            </Box>
          ))}
        </RowList>
      )}
    </Section>
  );
}

/**
 * The signed-in user's own profile (F-203 students, F-204 teachers): name and
 * phone can be edited; email is shown but changed only by an administrator.
 * Only changed fields are sent; the server's allow-list is the authority.
 * Teachers also see the courses they are assigned to.
 */
export function ProfilePage(): JSX.Element {
  const { refresh } = useAuth();
  const [profile, setProfile] = useState<OwnProfile | null>(null);
  const [courses, setCourses] = useState<AssignedCourse[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    profileApi
      .get(controller.signal)
      .then((view) => {
        setProfile(view.profile);
        setCourses(view.courses);
        setFullName(view.profile.fullName);
        setPhone(view.profile.phone ?? '');
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [reload]);

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load your profile"
        onRetry={() => setReload((n) => n + 1)}
      />
    );
  }
  if (!profile) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading your profile" />
      </Box>
    );
  }

  const changes: OwnProfileChanges = {};
  if (fullName.trim() !== profile.fullName) changes.fullName = fullName;
  const nextPhone = phone.trim() === '' ? null : phone.trim();
  if (nextPhone !== profile.phone) changes.phone = nextPhone;
  const dirty = Object.keys(changes).length > 0;

  const fieldError = (field: Field): string | undefined => {
    if (!(error instanceof ApiError)) return undefined;
    const messages = error.fieldErrors(field).map((f) => f.message);
    return messages.length > 0 ? messages.map(sentence).join(' ') : undefined;
  };
  const anyFieldError = Boolean(fieldError('fullName') ?? fieldError('phone'));

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const view = await profileApi.update(changes);
      const updated = view.profile;
      setProfile(updated);
      setCourses(view.courses);
      setFullName(updated.fullName);
      setPhone(updated.phone ?? '');
      setSaved(true);
      // The header shows the name from the session's user: fetch it again.
      if (changes.fullName !== undefined) await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack spacing={3} sx={{ maxWidth: 640 }}>
      <Box>
        <Typography variant="h5" component="h1">
          My profile
        </Typography>
        <Typography variant="body2" color="textSecondary">
          Keep your name and contact number up to date.
        </Typography>
      </Box>
      <Card>
        <CardContent sx={{ p: { xs: 2.5, sm: 3 }, '&:last-child': { pb: { xs: 2.5, sm: 3 } } }}>
          <Stack
            component="form"
            spacing={2.5}
            onSubmit={(e: FormEvent<HTMLFormElement>) => void handleSubmit(e)}
            noValidate
            aria-label="My profile"
          >
            <TextField
              label="Email"
              value={profile.email}
              fullWidth
              disabled
              helperText="You sign in with this address. Ask an administrator to change it."
            />
            <TextField
              label="Full name"
              name="fullName"
              autoComplete="name"
              required
              fullWidth
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                setSaved(false);
              }}
              error={Boolean(fieldError('fullName'))}
              helperText={fieldError('fullName')}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              label="Phone (optional)"
              name="phone"
              type="tel"
              autoComplete="tel"
              fullWidth
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSaved(false);
              }}
              error={Boolean(fieldError('phone'))}
              helperText={fieldError('phone') ?? 'Digits, spaces and + ( ) - . only.'}
              slotProps={{ htmlInput: { maxLength: 32 } }}
            />

            {error !== null && !anyFieldError ? (
              <ErrorState error={error} title="Could not save your profile" />
            ) : null}
            {saved ? (
              <Alert severity="success" role="status">
                Profile saved.
              </Alert>
            ) : null}

            <Box>
              <Button
                type="submit"
                variant="contained"
                loading={saving}
                disabled={!dirty || !fullName.trim()}
              >
                Save changes
              </Button>
            </Box>
          </Stack>
        </CardContent>
      </Card>
      {courses !== undefined ? <AssignedCourses courses={courses} /> : null}
    </Stack>
  );
}
