import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Autocomplete from '@mui/material/Autocomplete';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ApiError } from '../../api/client.js';
import type { Course } from '../../api/courses.js';
import { studentsApi, type Student } from '../../api/students.js';
import { ErrorState } from '../../components/ErrorState.js';

const SEARCH_DELAY_MS = 300;

const optionLabel = (s: Student): string =>
  `${s.fullName} (${s.email})${s.status === 'inactive' ? ' — inactive' : ''}`;

/** The server's refusal about the picked student, as a sentence for the field. */
function studentError(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code === 'ENROLLMENT_EXISTS') return 'This student is already enrolled in this course.';
  const [field] = error.fieldErrors('studentId');
  return field ? `This student ${field.message}.` : undefined;
}

export interface EnrollStudentDialogProps {
  /** The course to enroll into; `null` = closed. */
  course: Course | null;
  onClose: () => void;
  /** Sends the enrollment; throws to show the error in the dialog. */
  onSubmit: (course: Course, student: Student) => Promise<void>;
}

/**
 * Enroll one student in a course (F-501). Options come from a server-side
 * search; inactive students are listed but can't be picked (the server
 * refuses them too). Archived students never appear.
 */
export function EnrollStudentDialog({
  course,
  onClose,
  onSubmit,
}: EnrollStudentDialogProps): JSX.Element {
  const [picked, setPicked] = useState<Student | null>(null);
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<Student[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ value: unknown; title: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPicked(null);
    setSearch('');
    setOptions([]);
    setError(null);
  }, [course]);

  // The input shows the picked student's label; that text isn't a search.
  const term = picked && search === optionLabel(picked) ? '' : search;

  useEffect(() => {
    if (!course) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      studentsApi
        .list({ q: term, page: 1, pageSize: 20 }, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return;
          setOptions(page.items);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError({ value: err, title: 'Could not load students' });
          setLoading(false);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [course, term]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!course || !picked) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(course, picked);
    } catch (err) {
      setError({ value: err, title: 'Could not enroll the student' });
    } finally {
      setSaving(false);
    }
  }

  const fieldError = studentError(error?.value);

  return (
    <Dialog open={course !== null} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <form noValidate onSubmit={(e) => void handleSubmit(e)} aria-label="Enroll student">
        <DialogTitle>Enroll student</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <Typography color="text.secondary">
              The student gets access to {course?.title}
              {course?.status === 'draft' ? ' once the course is published' : ''}.
            </Typography>
            <Autocomplete<Student>
              value={picked}
              onChange={(_e, next) => {
                setPicked(next);
                setError(null);
              }}
              inputValue={search}
              onInputChange={(_e, next) => setSearch(next)}
              options={options}
              filterOptions={(all) => all} // The server already searched.
              getOptionLabel={optionLabel}
              getOptionKey={(s) => s.id}
              getOptionDisabled={(s) => s.status === 'inactive'}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              loading={loading}
              noOptionsText="No students found"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Student"
                  autoFocus
                  error={fieldError !== undefined}
                  helperText={fieldError ?? 'Search by name or email.'}
                />
              )}
            />
            {error && fieldError === undefined ? (
              <ErrorState error={error.value} title={error.title} />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" loading={saving} disabled={!picked}>
            Enroll
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
