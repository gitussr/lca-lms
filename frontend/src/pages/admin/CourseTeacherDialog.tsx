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
import type { Course, CourseTeachersInput } from '../../api/courses.js';
import { teachersApi } from '../../api/teachers.js';
import { ErrorState } from '../../components/ErrorState.js';

const SEARCH_DELAY_MS = 300;

/** What the picker needs from either an assigned or a listed teacher. */
interface Option {
  id: string;
  fullName: string;
  email: string;
}

const optionLabel = (t: Option): string => `${t.fullName} (${t.email})`;

/**
 * The request for "make `picked` the course's teacher". This screen manages
 * the primary teacher only (D3), so co-teachers assigned through the API are
 * kept; the previous primary is unassigned.
 */
export function teachersInput(course: Course, picked: Option | null): CourseTeachersInput {
  const others = course.teachers
    .filter((t) => !t.isPrimary && t.id !== picked?.id)
    .map((t) => t.id);
  if (!picked) return { teacherIds: others };
  return { teacherIds: [picked.id, ...others], primaryTeacherId: picked.id };
}

export interface CourseTeacherDialogProps {
  /** The course whose teacher is being set; `null` = closed. */
  course: Course | null;
  onClose: () => void;
  /** Sends the change; throws to show the error in the dialog. */
  onSubmit: (course: Course, input: CourseTeachersInput) => Promise<void>;
}

/** Set, change or remove a course's teacher (F-302). Options come from a server-side search. */
export function CourseTeacherDialog({
  course,
  onClose,
  onSubmit,
}: CourseTeacherDialogProps): JSX.Element {
  const [picked, setPicked] = useState<Option | null>(null);
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ value: unknown; title: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const primary = course?.teachers.find((t) => t.isPrimary) ?? null;
  const coTeachers = course?.teachers.filter((t) => !t.isPrimary) ?? [];

  useEffect(() => {
    setPicked(course?.teachers.find((t) => t.isPrimary) ?? null);
    setSearch('');
    setOptions([]);
    setError(null);
  }, [course]);

  // The input shows the picked teacher's label; that text isn't a search.
  const term = picked && search === optionLabel(picked) ? '' : search;

  useEffect(() => {
    if (!course) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      teachersApi
        .list({ q: term, page: 1, pageSize: 20 }, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return;
          setOptions(page.items);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError({ value: err, title: 'Could not load teachers' });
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
    if (!course) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(course, teachersInput(course, picked));
    } catch (err) {
      setError({ value: err, title: 'Could not save the teacher' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={course !== null} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <form noValidate onSubmit={(e) => void handleSubmit(e)} aria-label="Course teacher">
        <DialogTitle>Course teacher</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <Typography color="text.secondary">
              The teacher of {course?.title} can manage its content. Changing or removing them ends
              the previous teacher’s access right away.
            </Typography>
            <Autocomplete<Option>
              value={picked}
              onChange={(_e, next) => setPicked(next)}
              inputValue={search}
              onInputChange={(_e, next) => setSearch(next)}
              options={options}
              filterOptions={(all) => all} // The server already searched.
              getOptionLabel={optionLabel}
              getOptionKey={(t) => t.id}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              loading={loading}
              noOptionsText="No teachers found"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Teacher"
                  autoFocus
                  helperText="Search by name or email. Clear to leave the course without a teacher."
                />
              )}
            />
            {coTeachers.length > 0 ? (
              <Typography variant="body2" color="text.secondary">
                Also assigned: {coTeachers.map((t) => t.fullName).join(', ')}.
                {picked ? '' : ' Without a teacher picked here, the first of them takes over.'}
              </Typography>
            ) : null}
            {error ? <ErrorState error={error.value} title={error.title} /> : null}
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
            disabled={(picked?.id ?? null) === (primary?.id ?? null)}
          >
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
