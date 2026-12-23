import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TablePagination from '@mui/material/TablePagination';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { coursesApi, type Course, type CoursePage, type CourseStatus } from '../../api/courses.js';
import { enrollmentsApi } from '../../api/enrollments.js';
import { Link as RouterLink } from 'react-router-dom';
import { ErrorState, messageForError } from '../../components/ErrorState.js';
import { MoreIcon } from '../../components/icons.js';
import { Spinner } from '../../components/Spinner.js';
import { CourseFormDialog } from './CourseFormDialog.js';
import { CourseTeacherDialog } from './CourseTeacherDialog.js';
import { EnrollStudentDialog } from './EnrollStudentDialog.js';

type CourseDialogKind = 'form' | 'teacher' | 'enroll' | 'unpublish' | 'archive';

/** A course's pages as buttons, and what changes the course in a menu. */
function CourseActions({
  course: c,
  busy,
  onDialog,
  onPublish,
}: {
  course: Course;
  busy: boolean;
  onDialog: (kind: CourseDialogKind) => void;
  onPublish: () => void;
}): JSX.Element {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const item = (text: string, label: string, act: () => void, color?: string): JSX.Element => (
    <MenuItem
      aria-label={label}
      sx={{ color }}
      onClick={() => {
        setAnchor(null);
        act();
      }}
    >
      {text}
    </MenuItem>
  );
  return (
    <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end' }}>
      {(
        [
          ['Content', 'content'],
          ['Students', 'students'],
          ['Live classes', 'live-classes'],
        ] as const
      ).map(([text, path]) => (
        <Button
          key={path}
          size="small"
          color="inherit"
          component={RouterLink}
          to={`/admin/courses/${c.id}/${path}`}
          aria-label={`${text} of ${c.title}`}
        >
          {text}
        </Button>
      ))}
      <IconButton
        size="small"
        aria-label={`More actions for ${c.title}`}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        loading={busy}
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <MoreIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {item('Edit', `Edit ${c.title}`, () => onDialog('form'))}
        {item('Set teacher', `Set teacher for ${c.title}`, () => onDialog('teacher'))}
        {item('Enroll a student', `Enroll a student in ${c.title}`, () => onDialog('enroll'))}
        {c.status === 'draft'
          ? item('Publish', `Publish ${c.title}`, onPublish)
          : item('Unpublish', `Unpublish ${c.title}`, () => onDialog('unpublish'))}
        {item('Archive', `Archive ${c.title}`, () => onDialog('archive'), 'error.main')}
      </Menu>
    </Stack>
  );
}

const PAGE_SIZES = [10, 20, 50];
const SEARCH_DELAY_MS = 300;

const STATUS_LABEL: Record<CourseStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  archived: 'Archived',
};

function StatusChip({ status }: { status: CourseStatus }): JSX.Element {
  if (status === 'archived') return <Chip size="small" label="Archived" variant="outlined" />;
  return (
    <Chip
      size="small"
      label={STATUS_LABEL[status]}
      color={status === 'published' ? 'success' : 'info'}
    />
  );
}

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** The primary teacher's name, "+n" for co-teachers, or a dash. */
function teacherSummary({ teachers }: Course): string {
  const [first, ...rest] = teachers;
  if (!first) return '—';
  return rest.length > 0 ? `${first.fullName} +${rest.length}` : first.fullName;
}

type Dialogs =
  | { kind: 'none' }
  | { kind: 'form'; course: Course | null }
  | { kind: 'teacher'; course: Course }
  | { kind: 'enroll'; course: Course }
  | { kind: 'archive'; course: Course }
  | { kind: 'unpublish'; course: Course };

/**
 * Admin course catalogue (F-301): search, status filter, pagination; add /
 * edit in a dialog; set the teacher (F-302); archive with confirmation. New
 * courses are drafts: publish one in a click, unpublish after confirmation
 * (F-303). Enroll a student (F-501); open a course's students (F-503) or
 * its content (F-601). The server enforces every rule.
 */
export function CoursesPage(): JSX.Element {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<CourseStatus | ''>('');
  const [page, setPage] = useState(0); // MUI pages are 0-based; the API's are 1-based.
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<CoursePage | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<Dialogs>({ kind: 'none' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  // Debounce typing into the search box; a new search starts on page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search);
      setPage(0);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    coursesApi
      .list({ q, status: status || undefined, page: page + 1, pageSize }, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [q, status, page, pageSize, reload]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const closeDialog = (): void => setDialog({ kind: 'none' });

  async function setPublished(course: Course, publish: boolean): Promise<void> {
    setBusyId(course.id);
    try {
      await (publish ? coursesApi.publish(course.id) : coursesApi.unpublish(course.id));
      setNotice({
        text: publish
          ? `${course.title} is published.`
          : `${course.title} is back to draft. Students can’t see it now.`,
      });
      closeDialog();
      refresh();
    } catch (err) {
      setNotice({ text: messageForError(err), error: true });
    } finally {
      setBusyId(null);
    }
  }

  async function archive(course: Course): Promise<void> {
    setBusyId(course.id);
    try {
      await coursesApi.archive(course.id);
      setNotice({ text: `${course.title} was archived.` });
      closeDialog();
      refresh();
    } catch (err) {
      setNotice({ text: messageForError(err), error: true });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h5" component="h1">
          Courses
        </Typography>
        <Button variant="contained" onClick={() => setDialog({ kind: 'form', course: null })}>
          Add course
        </Button>
      </Stack>

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={{ xs: 1.5, sm: 2 }}
        sx={{ alignItems: { sm: 'center' } }}
      >
        <TextField
          label="Search title or slug"
          type="search"
          size="small"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flex: { sm: 1 }, minWidth: 220 }}
          slotProps={{ htmlInput: { maxLength: 100 } }}
        />
        <TextField
          select
          label="Status"
          size="small"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as CourseStatus | '');
            setPage(0);
          }}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value="">Active (not archived)</MenuItem>
          {(Object.keys(STATUS_LABEL) as CourseStatus[]).map((s) => (
            <MenuItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {loadError ? (
        <ErrorState error={loadError} title="Could not load courses" onRetry={refresh} />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading courses" />
        </Box>
      ) : (
        <Paper variant="outlined">
          <TableContainer>
            <Table size="small" aria-label="Courses">
              <TableHead>
                <TableRow>
                  <TableCell>Title</TableCell>
                  <TableCell>Slug</TableCell>
                  <TableCell>Teacher</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Updated</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <Typography color="textSecondary" sx={{ py: 3, textAlign: 'center' }}>
                        {q || status
                          ? 'No courses match these filters.'
                          : 'No courses yet. Add the first one.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  data.items.map((c) => (
                    <TableRow key={c.id} hover>
                      <TableCell>{c.title}</TableCell>
                      <TableCell sx={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                        {c.slug}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{teacherSummary(c)}</TableCell>
                      <TableCell>
                        <StatusChip status={c.status} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(c.updatedAt)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {c.status === 'archived' ? null : (
                          <CourseActions
                            course={c}
                            busy={busyId === c.id}
                            onDialog={(kind) => setDialog({ kind, course: c })}
                            onPublish={() => void setPublished(c, true)}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={data.total}
            page={page}
            rowsPerPage={pageSize}
            rowsPerPageOptions={PAGE_SIZES}
            onPageChange={(_e, next) => setPage(next)}
            onRowsPerPageChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
            }}
          />
        </Paper>
      )}

      <CourseFormDialog
        open={dialog.kind === 'form'}
        course={dialog.kind === 'form' ? dialog.course : null}
        onClose={closeDialog}
        onSubmit={async (input) => {
          const editing = dialog.kind === 'form' ? dialog.course : null;
          if (editing) {
            await coursesApi.update(editing.id, input);
            setNotice({ text: 'Course updated.' });
          } else {
            await coursesApi.create(input);
            setNotice({ text: 'Course added as a draft. Students can’t see it yet.' });
          }
          closeDialog();
          refresh();
        }}
      />

      <CourseTeacherDialog
        course={dialog.kind === 'teacher' ? dialog.course : null}
        onClose={closeDialog}
        onSubmit={async (course, input) => {
          const [teacher] = (await coursesApi.setTeachers(course.id, input)).teachers;
          setNotice({
            text: teacher
              ? `${teacher.fullName} now teaches ${course.title}.`
              : `${course.title} has no teacher now.`,
          });
          closeDialog();
          refresh();
        }}
      />

      <EnrollStudentDialog
        course={dialog.kind === 'enroll' ? dialog.course : null}
        onClose={closeDialog}
        onSubmit={async (course, student) => {
          await enrollmentsApi.enroll({ studentId: student.id, courseId: course.id });
          setNotice({ text: `${student.fullName} is enrolled in ${course.title}.` });
          closeDialog();
        }}
      />

      <Dialog open={dialog.kind === 'unpublish'} onClose={closeDialog}>
        <DialogTitle>Unpublish course?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {dialog.kind === 'unpublish' ? dialog.course.title : ''} will go back to draft and
            students will no longer see it. Its content, teachers, enrollments and progress are
            kept, and you can publish it again at any time.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeDialog}>Cancel</Button>
          <Button
            variant="contained"
            loading={dialog.kind === 'unpublish' && busyId === dialog.course.id}
            onClick={() => {
              if (dialog.kind === 'unpublish') void setPublished(dialog.course, false);
            }}
          >
            Unpublish
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialog.kind === 'archive'} onClose={closeDialog}>
        <DialogTitle>Archive course?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {dialog.kind === 'archive' ? dialog.course.title : ''} will be hidden from everyone and
            become read-only. Its content and history are kept, and its slug stays reserved.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeDialog}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            loading={dialog.kind === 'archive' && busyId === dialog.course.id}
            onClick={() => {
              if (dialog.kind === 'archive') void archive(dialog.course);
            }}
          >
            Archive
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={notice?.error ? null : 5000}
        onClose={(_e, reason) => {
          if (reason !== 'clickaway') setNotice(null);
        }}
      >
        <Alert
          severity={notice?.error ? 'error' : 'success'}
          variant="filled"
          onClose={() => setNotice(null)}
          sx={{ width: '100%' }}
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
