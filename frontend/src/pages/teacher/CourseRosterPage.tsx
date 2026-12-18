import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TablePagination from '@mui/material/TablePagination';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import { enrollmentsApi, type CourseRoster } from '../../api/enrollments.js';
import { EnrollmentStatusChip } from '../../components/EnrollmentStatusChip.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/**
 * Teacher's class list for one assigned course (F-503). Names and statuses
 * only — no contact details (least privilege). Withdrawn students are hidden
 * unless asked for. The server refuses (403) any course the teacher isn't
 * assigned to.
 */
export function CourseRosterPage(): JSX.Element {
  const { id = '' } = useParams();
  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<CourseRoster | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    enrollmentsApi
      .roster(
        id,
        { status: showWithdrawn ? 'withdrawn' : undefined, page: page + 1, pageSize },
        controller.signal,
      )
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [id, showWithdrawn, page, pageSize, reload]);

  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to="/teacher/profile" size="small" sx={{ ml: -1 }}>
          ← My courses
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data ? `${data.course.title} — students` : 'Students'}
        </Typography>
      </Box>

      <FormControlLabel
        control={
          <Switch
            checked={showWithdrawn}
            onChange={(e) => {
              setShowWithdrawn(e.target.checked);
              setPage(0);
            }}
          />
        }
        label="Show withdrawn students only"
      />

      {error ? (
        <ErrorState
          error={error}
          title="Could not load the class list"
          onRetry={() => setReload((n) => n + 1)}
        />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading students" />
        </Box>
      ) : (
        <Paper variant="outlined">
          <TableContainer>
            <Table size="small" aria-label="Students">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Enrolled</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
                        {showWithdrawn ? 'No withdrawn students.' : 'No students enrolled yet.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  data.items.map((s) => (
                    <TableRow key={s.enrollmentId}>
                      <TableCell>{s.fullName}</TableCell>
                      <TableCell>
                        <EnrollmentStatusChip status={s.status} />
                      </TableCell>
                      <TableCell>{formatDate(s.enrolledAt)}</TableCell>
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
            rowsPerPageOptions={[10, 20, 50]}
            onPageChange={(_e, next) => setPage(next)}
            onRowsPerPageChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
            }}
          />
        </Paper>
      )}
    </Stack>
  );
}
