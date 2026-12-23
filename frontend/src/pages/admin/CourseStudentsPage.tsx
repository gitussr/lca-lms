import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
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
import { coursesApi, type Course } from '../../api/courses.js';
import {
  ENROLLMENT_STATUSES,
  enrollmentsApi,
  type Enrollment,
  type EnrollmentPage,
  type EnrollmentStatus,
} from '../../api/enrollments.js';
import { ErrorState, messageForError } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { EnrollStudentDialog } from './EnrollStudentDialog.js';
import {
  EnrollmentStatusChip,
  ENROLLMENT_STATUS_LABEL,
} from '../../components/EnrollmentStatusChip.js';

const PAGE_SIZES = [10, 20, 50];

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** What each target status is called as an action. */
const ACTION_LABEL: Record<EnrollmentStatus, string> = {
  active: 'Reactivate',
  suspended: 'Suspend',
  completed: 'Mark completed',
  withdrawn: 'Withdraw…',
};

const DONE_TEXT: Record<EnrollmentStatus, string> = {
  active: 'is active again',
  suspended: 'is suspended',
  completed: 'is marked completed',
  withdrawn: 'is withdrawn',
};

/**
 * Admin roster of one course (F-503): every enrollment with its status,
 * filterable and paginated; change a status from the row menu (F-502) —
 * withdrawing asks first; enroll another student (F-501). Students can only
 * open a course while their enrollment is active (F-504).
 */
export function CourseStudentsPage(): JSX.Element {
  const { id = '' } = useParams();
  const [course, setCourse] = useState<Course | null>(null);
  const [courseError, setCourseError] = useState<unknown>(null);
  const [status, setStatus] = useState<EnrollmentStatus | ''>('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<EnrollmentPage | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; enrollment: Enrollment } | null>(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState<Enrollment | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    coursesApi
      .get(id, controller.signal)
      .then(setCourse)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setCourseError(err);
      });
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    enrollmentsApi
      .list(
        { courseId: id, status: status || undefined, page: page + 1, pageSize },
        controller.signal,
      )
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [id, status, page, pageSize, reload]);

  async function changeStatus(enrollment: Enrollment, to: EnrollmentStatus): Promise<void> {
    setMenu(null);
    setBusyId(enrollment.id);
    try {
      await enrollmentsApi.setStatus(enrollment.id, to);
      setNotice({ text: `${enrollment.student.fullName} ${DONE_TEXT[to]}.` });
      setConfirmWithdraw(null);
      refresh();
    } catch (err) {
      setNotice({ text: messageForError(err), error: true });
    } finally {
      setBusyId(null);
    }
  }

  if (courseError) {
    return <ErrorState error={courseError} title="Could not load this course" />;
  }

  const archived = course?.status === 'archived';

  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to="/admin/courses" size="small" sx={{ ml: -1 }}>
          ← Courses
        </Button>
        <Stack
          direction="row"
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            mt: 1,
            gap: 1.5,
          }}
        >
          <Typography variant="h5" component="h1">
            {course ? `${course.title} — students` : 'Students'}
          </Typography>
          {course && !archived ? (
            <Button variant="contained" onClick={() => setEnrolling(true)}>
              Enroll student
            </Button>
          ) : null}
        </Stack>
        {course?.status === 'draft' ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is a draft. Enrolled students will see it once it is published.
          </Alert>
        ) : null}
        {archived ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its enrollments are kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <TextField
        select
        label="Status"
        size="small"
        value={status}
        onChange={(e) => {
          setStatus(e.target.value as EnrollmentStatus | '');
          setPage(0);
        }}
        sx={{ maxWidth: 220 }}
      >
        <MenuItem value="">All statuses</MenuItem>
        {ENROLLMENT_STATUSES.map((s) => (
          <MenuItem key={s} value={s}>
            {ENROLLMENT_STATUS_LABEL[s]}
          </MenuItem>
        ))}
      </TextField>

      {loadError ? (
        <ErrorState error={loadError} title="Could not load enrollments" onRetry={refresh} />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading enrollments" />
        </Box>
      ) : (
        <Paper variant="outlined">
          <TableContainer>
            <Table size="small" aria-label="Enrolled students">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Email</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Enrolled</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <Typography color="textSecondary" sx={{ py: 3, textAlign: 'center' }}>
                        {status ? 'No enrollments with this status.' : 'No students enrolled yet.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  data.items.map((e) => (
                    <TableRow key={e.id} hover>
                      <TableCell>
                        {e.student.fullName}
                        {e.student.status !== 'active' ? (
                          <Chip
                            size="small"
                            variant="outlined"
                            label={`Account ${e.student.status}`}
                            sx={{ ml: 1 }}
                          />
                        ) : null}
                      </TableCell>
                      <TableCell>{e.student.email}</TableCell>
                      <TableCell>
                        <EnrollmentStatusChip status={e.status} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {formatDate(e.enrolledAt)}
                      </TableCell>
                      <TableCell align="right">
                        {archived ? null : (
                          <Button
                            size="small"
                            aria-label={`Change status for ${e.student.fullName}`}
                            aria-haspopup="menu"
                            loading={busyId === e.id}
                            onClick={(ev) => setMenu({ anchor: ev.currentTarget, enrollment: e })}
                          >
                            Change status
                          </Button>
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

      <Menu anchorEl={menu?.anchor} open={menu !== null} onClose={() => setMenu(null)}>
        {menu
          ? ENROLLMENT_STATUSES.filter((s) => s !== menu.enrollment.status).map((s) => (
              <MenuItem
                key={s}
                onClick={() => {
                  if (s === 'withdrawn') {
                    setConfirmWithdraw(menu.enrollment);
                    setMenu(null);
                  } else {
                    void changeStatus(menu.enrollment, s);
                  }
                }}
              >
                {ACTION_LABEL[s]}
              </MenuItem>
            ))
          : null}
      </Menu>

      <Dialog open={confirmWithdraw !== null} onClose={() => setConfirmWithdraw(null)}>
        <DialogTitle>Withdraw student?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirmWithdraw?.student.fullName} will lose access to {course?.title} right away.
            Their enrollment and progress are kept, and you can reactivate them later.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmWithdraw(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            loading={confirmWithdraw !== null && busyId === confirmWithdraw.id}
            onClick={() => {
              if (confirmWithdraw) void changeStatus(confirmWithdraw, 'withdrawn');
            }}
          >
            Withdraw
          </Button>
        </DialogActions>
      </Dialog>

      <EnrollStudentDialog
        course={enrolling ? course : null}
        onClose={() => setEnrolling(false)}
        onSubmit={async (c, student) => {
          await enrollmentsApi.enroll({ studentId: student.id, courseId: c.id });
          setNotice({ text: `${student.fullName} is enrolled in ${c.title}.` });
          setEnrolling(false);
          refresh();
        }}
      />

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
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
