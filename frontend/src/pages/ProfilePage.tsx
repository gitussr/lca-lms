import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ApiError } from '../api/client.js';
import { profileApi, type OwnProfile, type OwnProfileChanges } from '../api/profile.js';
import { useAuth } from '../auth/useAuth.js';
import { ErrorState } from '../components/ErrorState.js';
import { Spinner } from '../components/Spinner.js';

type Field = 'fullName' | 'phone';

function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1) + '.';
}

/**
 * The student's own profile (F-203): name and phone can be edited; email is
 * shown but changed only by an administrator. Only changed fields are sent;
 * the server's allow-list is the authority.
 */
export function ProfilePage(): JSX.Element {
  const { refresh } = useAuth();
  const [profile, setProfile] = useState<OwnProfile | null>(null);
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
      .then((p) => {
        setProfile(p);
        setFullName(p.fullName);
        setPhone(p.phone ?? '');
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
      const updated = await profileApi.update(changes);
      setProfile(updated);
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
    <Card sx={{ maxWidth: 560 }}>
      <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
        <Typography variant="h6" component="h1">
          My profile
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Keep your name and contact number up to date.
        </Typography>

        <Stack
          component="form"
          spacing={2.5}
          sx={{ mt: 3 }}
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
  );
}
