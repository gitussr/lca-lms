import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { ApiError } from '../../api/client.js';
import { slugify, type Course, type CourseInput } from '../../api/courses.js';
import { ErrorState } from '../../components/ErrorState.js';

export interface CourseFormDialogProps {
  open: boolean;
  /** The course being edited, or `null` to create one. */
  course: Course | null;
  onClose: () => void;
  /** Sends the form; throws an `ApiError` to show server-side field errors. */
  onSubmit: (input: CourseInput) => Promise<void>;
}

type Field = 'title' | 'slug' | 'description';

function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1) + '.';
}

/**
 * Create / edit a course (F-301): title, slug, optional description. While
 * creating, the slug follows the title until the admin edits it. The server
 * validates everything; its field errors (including `SLUG_TAKEN`) show under
 * the matching input.
 */
export function CourseFormDialog({
  open,
  course,
  onClose,
  onSubmit,
}: CourseFormDialogProps): JSX.Element {
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(course?.title ?? '');
    setSlug(course?.slug ?? '');
    setSlugTouched(course !== null);
    setDescription(course?.description ?? '');
    setError(null);
  }, [open, course]);

  const fieldError = (field: Field): string | undefined => {
    if (!(error instanceof ApiError)) return undefined;
    const messages =
      error.code === 'SLUG_TAKEN'
        ? field === 'slug'
          ? ['is already used by another course']
          : []
        : error.fieldErrors(field).map((f) => f.message);
    return messages.length > 0 ? messages.map(sentence).join(' ') : undefined;
  };
  const anyFieldError = (['title', 'slug', 'description'] as const).some((f) => fieldError(f));

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title,
        slug: slug.trim(),
        description: description.trim() === '' ? null : description,
      });
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const heading = course ? 'Edit course' : 'Add course';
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
              onChange={(e) => {
                setTitle(e.target.value);
                if (!slugTouched) setSlug(slugify(e.target.value));
              }}
              error={Boolean(fieldError('title'))}
              helperText={fieldError('title')}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              label="Slug"
              name="slug"
              required
              fullWidth
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value);
                setSlugTouched(true);
              }}
              error={Boolean(fieldError('slug'))}
              helperText={
                fieldError('slug') ?? 'Used in links. Lower-case letters, digits and hyphens.'
              }
              slotProps={{ htmlInput: { maxLength: 80, spellCheck: false } }}
            />
            <TextField
              label="Description (optional)"
              name="description"
              fullWidth
              multiline
              minRows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              error={Boolean(fieldError('description'))}
              helperText={fieldError('description')}
              slotProps={{ htmlInput: { maxLength: 5000 } }}
            />
            {error !== null && !anyFieldError ? (
              <ErrorState error={error} title="Could not save the course" />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            loading={saving}
            disabled={!title.trim() || !slug.trim()}
          >
            {course ? 'Save' : 'Add course'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
