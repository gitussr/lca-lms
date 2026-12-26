import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { ApiError } from '../../api/client.js';
import type { LiveClass, LiveClassInput } from '../../api/live-classes.js';
import { ErrorState } from '../../components/ErrorState.js';
import {
  durationMinutes,
  fromLocalInput,
  localTimeZone,
  toLocalInput,
} from '../../components/live-class-time.js';

export interface LiveClassFormDialogProps {
  open: boolean;
  /** The class being edited, or `null` to schedule one. */
  liveClass: LiveClass | null;
  lessons: { id: string; title: string }[];
  /** Whether a class can be held in the LMS itself. */
  callsAvailable: boolean;
  onClose: () => void;
  /** Sends the form; throws an `ApiError` to show server-side field errors. */
  onSubmit: (input: LiveClassInput) => Promise<void>;
}

const FIELDS = ['title', 'startsAt', 'durationMinutes', 'meetingUrl', 'lessonId'] as const;
type Field = (typeof FIELDS)[number];

function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1) + '.';
}

/**
 * Schedule or edit a live class (F-801, F-802). The time is entered in the
 * user's own time zone and sent as UTC. The server validates everything; its
 * field errors show under the matching input.
 */
export function LiveClassFormDialog({
  open,
  liveClass,
  lessons,
  callsAvailable,
  onClose,
  onSubmit,
}: LiveClassFormDialogProps): JSX.Element {
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('60');
  const [inApp, setInApp] = useState(true);
  const [meetingUrl, setMeetingUrl] = useState('');
  const [lessonId, setLessonId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(liveClass?.title ?? '');
    setStart(liveClass ? toLocalInput(liveClass.startsAt) : '');
    setDuration(liveClass ? String(durationMinutes(liveClass)) : '60');
    setInApp(liveClass ? liveClass.inApp : callsAvailable);
    setMeetingUrl(liveClass?.meetingUrl ?? '');
    setLessonId(liveClass?.lesson?.id ?? '');
    setError(null);
  }, [open, liveClass, callsAvailable]);

  const fieldError = (field: Field): string | undefined => {
    if (!(error instanceof ApiError)) return undefined;
    const messages = error.fieldErrors(field).map((f) => f.message);
    return messages.length > 0 ? messages.map(sentence).join(' ') : undefined;
  };
  const anyFieldError = FIELDS.some((f) => fieldError(f));

  const minutes = Number(duration);
  // An untouched start is sent back exactly: the input has no seconds.
  const startsAt =
    liveClass && start === toLocalInput(liveClass.startsAt)
      ? liveClass.startsAt
      : fromLocalInput(start);
  const complete =
    title.trim() !== '' &&
    startsAt !== null &&
    Number.isInteger(minutes) &&
    minutes > 0 &&
    (inApp || meetingUrl.trim() !== '');

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!complete) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title,
        startsAt,
        durationMinutes: minutes,
        meetingUrl: inApp ? null : meetingUrl.trim(),
        lessonId: lessonId || null,
      });
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const heading = liveClass ? 'Edit live class' : 'Schedule live class';
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <form noValidate onSubmit={(e) => void handleSubmit(e)} aria-label={heading}>
        <DialogTitle>{heading}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <TextField
              label="Title"
              name="title"
              required
              autoFocus
              fullWidth
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              error={Boolean(fieldError('title'))}
              helperText={fieldError('title')}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              label="Starts"
              name="startsAt"
              type="datetime-local"
              required
              fullWidth
              value={start}
              onChange={(e) => setStart(e.target.value)}
              error={Boolean(fieldError('startsAt'))}
              helperText={fieldError('startsAt') ?? `In your time zone (${localTimeZone()}).`}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label="Length in minutes"
              name="durationMinutes"
              type="number"
              required
              fullWidth
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              error={Boolean(fieldError('durationMinutes'))}
              helperText={fieldError('durationMinutes')}
              slotProps={{ htmlInput: { min: 5, max: 480, step: 5 } }}
            />
            {callsAvailable || liveClass?.inApp ? (
              <TextField
                select
                label="Where"
                name="where"
                fullWidth
                value={inApp ? 'app' : 'link'}
                onChange={(e) => setInApp(e.target.value === 'app')}
                helperText={
                  inApp ? 'Students join here in LCA LMS, shortly before the class starts.' : null
                }
              >
                <MenuItem value="app">In LCA LMS</MenuItem>
                <MenuItem value="link">Another service, with a link</MenuItem>
              </TextField>
            ) : null}
            {inApp ? null : (
              <TextField
                label="Meeting link"
                name="meetingUrl"
                type="url"
                required
                fullWidth
                value={meetingUrl}
                onChange={(e) => setMeetingUrl(e.target.value)}
                error={Boolean(fieldError('meetingUrl'))}
                helperText={
                  fieldError('meetingUrl') ??
                  'From Google Meet, Zoom or similar. Students get it shortly before the class starts.'
                }
                slotProps={{ htmlInput: { maxLength: 2000, spellCheck: false } }}
              />
            )}
            <TextField
              select
              label="Lesson (optional)"
              name="lessonId"
              fullWidth
              value={lessonId}
              onChange={(e) => setLessonId(e.target.value)}
              error={Boolean(fieldError('lessonId'))}
              helperText={fieldError('lessonId')}
            >
              <MenuItem value="">No lesson</MenuItem>
              {lessons.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.title}
                </MenuItem>
              ))}
            </TextField>
            {error !== null && !anyFieldError ? (
              <ErrorState error={error} title="Could not save the live class" />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" loading={saving} disabled={!complete}>
            {liveClass ? 'Save' : 'Schedule'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
