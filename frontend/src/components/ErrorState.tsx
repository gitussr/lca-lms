import type { JSX } from 'react';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { ApiError, NetworkError } from '../api/client.js';

export interface ErrorStateProps {
  /** The caught error, or a ready-made message. */
  error?: unknown;
  title?: string;
  /** Overrides the sentence derived from `error` (the request reference is still shown). */
  message?: string;
  /** When provided, renders a "Try again" button. */
  onRetry?: () => void;
}

/** Turn any thrown value into a short, user-safe sentence. */
export function messageForError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'We could not reach the server. Check your connection and try again.';
  }
  if (error instanceof ApiError) {
    if (error.isUnauthorized) return 'Your session has expired. Please sign in again.';
    if (error.isForbidden) return 'You do not have access to this.';
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return 'Something went wrong.';
}

/** Inline error panel (M3 error colours) with an optional retry action and a support reference. */
export function ErrorState({
  error,
  title = 'Something went wrong',
  message,
  onRetry,
}: ErrorStateProps): JSX.Element {
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <Alert
      severity="error"
      role="alert"
      sx={{
        width: '100%',
        maxWidth: 560,
        bgcolor: 'm3.errorContainer',
        color: 'm3.onErrorContainer',
      }}
      action={
        onRetry ? (
          <Button color="inherit" size="small" onClick={onRetry}>
            Try again
          </Button>
        ) : undefined
      }
    >
      <AlertTitle>{title}</AlertTitle>
      {message ?? messageForError(error)}
      {requestId ? (
        <Typography variant="caption" component="p" sx={{ mt: 0.5, opacity: 0.8 }}>
          Reference: {requestId}
        </Typography>
      ) : null}
    </Alert>
  );
}
