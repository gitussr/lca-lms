import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { api, ApiError } from '../api/client.js';
import { CenteredScreen } from '../components/CenteredScreen.js';
import { ErrorState } from '../components/ErrorState.js';
import { PasswordField } from '../components/PasswordField.js';

/** Mirrors the backend policy floor (F-102); the server remains the authority. */
const MIN_LENGTH = 12;

/** The token travels in the fragment (`#token=…`), never sent to a server. */
function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
}

/**
 * Public page behind an admin-issued link (F-109): choose a password with a
 * one-time token — a new account's first password, or a reset.
 *
 * The token is read from the URL fragment once and then removed from the
 * address bar, so it doesn't linger in history or get shared by accident. On
 * success the user is sent to sign in; every older session is already gone.
 */
export function SetPasswordPage(): JSX.Element {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => tokenFromHash(location.hash));
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (location.hash) navigate({ pathname: location.pathname, hash: '' }, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  const badLink = error instanceof ApiError && error.code === 'INVALID_SET_PASSWORD_LINK';
  const issues =
    error instanceof ApiError ? error.fieldErrors('newPassword').map((f) => f.message) : [];
  const otherError = error !== null && !badLink && issues.length === 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (next !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setSubmitting(true);
    try {
      await api.post('/auth/set-password', { token, newPassword: next });
      setNext('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  let body: JSX.Element;
  if (done) {
    body = (
      <Stack spacing={2.5} sx={{ mt: 3 }}>
        <Alert severity="success" role="status">
          Your password is set. Sign in with your email and the new password.
        </Alert>
        <Button component={RouterLink} to="/login" variant="contained" size="large">
          Go to sign in
        </Button>
      </Stack>
    );
  } else if (!token || badLink) {
    body = (
      <Stack spacing={2.5} sx={{ mt: 3 }}>
        <ErrorState
          error={error}
          title="This link can't be used"
          message={
            token
              ? 'This link is invalid, was already used, or has expired. Ask your administrator for a new one.'
              : 'This link is incomplete. Open the full link you were sent, or ask your administrator for a new one.'
          }
        />
        <Button component={RouterLink} to="/login">
          Back to sign in
        </Button>
      </Stack>
    );
  } else {
    body = (
      <Stack
        component="form"
        spacing={2.5}
        sx={{ mt: 3 }}
        onSubmit={(e: FormEvent<HTMLFormElement>) => void handleSubmit(e)}
        noValidate
      >
        <PasswordField
          label="New password"
          name="new-password"
          autoComplete="new-password"
          required
          fullWidth
          autoFocus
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
          helperText={mismatch ? 'The passwords do not match.' : undefined}
        />
        {otherError ? <ErrorState error={error} title="Could not set password" /> : null}
        <Button
          type="submit"
          variant="contained"
          size="large"
          fullWidth
          loading={submitting}
          disabled={!next || !confirm}
        >
          Set password
        </Button>
      </Stack>
    );
  }

  return (
    <CenteredScreen>
      <Card component="main" sx={{ width: '100%', maxWidth: 420 }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
          <Typography variant="h6" component="h1">
            Choose your password
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            LCA LMS — set the password you&apos;ll sign in with.
          </Typography>
          {body}
        </CardContent>
      </Card>
    </CenteredScreen>
  );
}
