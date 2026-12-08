import { useState } from 'react';
import type { FormEvent, JSX } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api/client.js';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CenteredScreen } from '../components/CenteredScreen.js';
import { ErrorState } from '../components/ErrorState.js';
import { VisibilityIcon, VisibilityOffIcon } from '../components/icons.js';
import { useAuth } from '../auth/useAuth.js';
import { homePathForRole } from '../auth/types.js';

interface LocationState {
  from?: { pathname?: string };
}

/**
 * Public sign-in screen (Material 3: outlined card, outlined text fields,
 * filled button, show/hide password toggle per NIST 800-63B §5.1.1.2).
 *
 * The form posts to `POST /api/v1/auth/login` (F-103) through the shared API
 * client; failures surface through the shared <ErrorState>, with every 401
 * collapsed into one generic message. Already-authenticated visitors are
 * redirected to their home.
 */
export function LoginPage(): JSX.Element {
  const { status, user, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (status === 'authenticated' && user) {
    const target =
      (location.state as LocationState | null)?.from?.pathname ?? homePathForRole(user.role);
    return <Navigate to={target} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/auth/login', { email, password });
      await refresh();
      navigate(homePathForRole(user?.role ?? 'student'), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <CenteredScreen>
      <Card component="main" sx={{ width: '100%', maxWidth: 420 }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
          <Typography variant="h6" component="h1">
            Sign in to LCA LMS
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Accounts are created by an administrator.
          </Typography>

          <Stack
            component="form"
            spacing={2.5}
            sx={{ mt: 3 }}
            onSubmit={(e: FormEvent<HTMLFormElement>) => void handleSubmit(e)}
            noValidate
          >
            <TextField
              label="Email"
              type="email"
              name="email"
              autoComplete="username"
              required
              fullWidth
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />

            <TextField
              label="Password"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="current-password"
              required
              fullWidth
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        edge="end"
                        aria-label="Show password"
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />

            {error ? (
              <ErrorState
                error={error}
                title="Could not sign in"
                // A 401 here means bad credentials, not an expired session — and is
                // deliberately one generic sentence so it never reveals which field was wrong.
                message={
                  error instanceof ApiError && error.isUnauthorized
                    ? 'Incorrect email or password.'
                    : undefined
                }
              />
            ) : null}

            <Button type="submit" variant="contained" size="large" fullWidth loading={submitting}>
              Sign in
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </CenteredScreen>
  );
}
