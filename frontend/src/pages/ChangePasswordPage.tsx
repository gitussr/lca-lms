import { useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { api, ApiError } from '../api/client.js';
import { ErrorState } from '../components/ErrorState.js';
import { PasswordField } from '../components/PasswordField.js';

/** Mirrors the backend policy floor (F-102); the server remains the authority. */
const MIN_LENGTH = 12;

function policyIssues(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  return error.fieldErrors('newPassword').map((f) => f.message);
}

/**
 * Change own password (F-108): `POST /api/v1/auth/change-password`.
 *
 * The current password is required. On success the server signs out every
 * other device and rotates this one's session cookie, so the user simply
 * stays here and sees a confirmation.
 */
export function ChangePasswordPage(): JSX.Element {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);

  const wrongCurrent = error instanceof ApiError && error.code === 'INVALID_CURRENT_PASSWORD';
  const issues = policyIssues(error);
  const otherError = error !== null && !wrongCurrent && issues.length === 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setDone(false);
    setError(null);
    if (next !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setSubmitting(true);
    try {
      await api.post('/auth/change-password', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Stack spacing={3} sx={{ maxWidth: 480 }}>
      <Box>
        <Typography variant="h5" component="h1">
          Change password
        </Typography>
        <Typography variant="body2" color="textSecondary">
          You&apos;ll stay signed in here. Every other device will be signed out.
        </Typography>
      </Box>
      <Card>
        <CardContent sx={{ p: { xs: 2.5, sm: 3 }, '&:last-child': { pb: { xs: 2.5, sm: 3 } } }}>
          <Stack
            component="form"
            spacing={2.5}
            onSubmit={(e: FormEvent<HTMLFormElement>) => void handleSubmit(e)}
            noValidate
          >
            <PasswordField
              label="Current password"
              name="current-password"
              autoComplete="current-password"
              required
              fullWidth
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              error={wrongCurrent}
              helperText={wrongCurrent ? 'That is not your current password.' : undefined}
            />
            <PasswordField
              label="New password"
              name="new-password"
              autoComplete="new-password"
              required
              fullWidth
              value={next}
              onChange={(e) => setNext(e.target.value)}
              error={issues.length > 0}
              helperText={
                issues.length > 0
                  ? issues.map((i) => i.charAt(0).toUpperCase() + i.slice(1)).join('. ') + '.'
                  : `At least ${MIN_LENGTH} characters. A few unrelated words make a strong one.`
              }
            />
            <PasswordField
              label="Confirm new password"
              name="confirm-password"
              autoComplete="new-password"
              required
              fullWidth
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              error={mismatch}
              helperText={mismatch ? 'The new passwords do not match.' : undefined}
            />

            {otherError ? <ErrorState error={error} title="Could not change password" /> : null}
            {done ? (
              <Alert severity="success" role="status">
                Password changed. Your other devices have been signed out.
              </Alert>
            ) : null}

            <Button
              type="submit"
              variant="contained"
              size="large"
              loading={submitting}
              disabled={!current || !next || !confirm}
            >
              Change password
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
