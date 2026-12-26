import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { liveClassesApi, type CourseLiveClasses, type LiveClass } from '../../api/live-classes.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { LiveClassCard, LiveClassList, MeetingButton } from '../../components/LiveClassCard.js';
import { isOnNow } from '../../components/live-class-time.js';
import { EmptyPanel } from '../../components/Panel.js';
import { Spinner } from '../../components/Spinner.js';
import { LiveClassFormDialog } from './LiveClassFormDialog.js';

type OpenDialog =
  | { kind: 'none' }
  | { kind: 'form'; liveClass: LiveClass | null }
  | { kind: 'cancel'; liveClass: LiveClass };

/**
 * A course's live classes (F-801, F-802): schedule, edit, cancel, open the
 * meeting. Shared by admins (any course) and assigned teachers; the server
 * decides who may do what. An archived course is read-only.
 */
export function CourseLiveClassesPage(): JSX.Element {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [data, setData] = useState<CourseLiveClasses | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<OpenDialog>({ kind: 'none' });
  const [cancelError, setCancelError] = useState<unknown>(null);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const closeDialog = (): void => setDialog({ kind: 'none' });

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    liveClassesApi
      .list(id, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [id, reload]);

  async function cancelClass(liveClass: LiveClass): Promise<void> {
    setCancelling(true);
    setCancelError(null);
    try {
      await liveClassesApi.cancel(id, liveClass.id);
      setNotice(`${liveClass.title} is cancelled.`);
      closeDialog();
      refresh();
    } catch (err) {
      setCancelError(err);
    } finally {
      setCancelling(false);
    }
  }

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this course's live classes"
        onRetry={refresh}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading live classes" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';
  const about = (c: LiveClass): string | undefined => c.lesson?.title;

  return (
    <Stack spacing={3}>
      <Box>
        <Button
          component={RouterLink}
          to={isAdmin ? '/admin/courses' : '/teacher'}
          size="small"
          sx={{ ml: -1 }}
        >
          {isAdmin ? '← Courses' : '← My courses'}
        </Button>
        <Stack
          direction="row"
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            mt: 1,
            gap: 2,
          }}
        >
          <Typography variant="h5" component="h1">
            {data.course.title} — live classes
          </Typography>
          {readOnly ? null : (
            <Button
              variant="contained"
              onClick={() => setDialog({ kind: 'form', liveClass: null })}
            >
              Schedule live class
            </Button>
          )}
        </Stack>
        {data.course.status === 'draft' ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is a draft. Students see its live classes once it is published.
          </Alert>
        ) : null}
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its live classes are kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <Box component="section">
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
          Upcoming
        </Typography>
        {data.upcoming.length === 0 ? (
          <EmptyPanel title="No upcoming live classes." />
        ) : (
          <LiveClassList label="Upcoming live classes">
            {data.upcoming.map((c) => (
              <LiveClassCard
                key={c.id}
                liveClass={c}
                about={about(c)}
                highlight={c.status === 'scheduled' && !readOnly && isOnNow(c)}
                actions={
                  c.status === 'cancelled' || readOnly ? null : (
                    <>
                      <Button
                        color={isOnNow(c) ? 'inherit' : 'primary'}
                        aria-label={`Edit ${c.title}`}
                        onClick={() => setDialog({ kind: 'form', liveClass: c })}
                      >
                        Edit
                      </Button>
                      <Button
                        color={isOnNow(c) ? 'inherit' : 'error'}
                        aria-label={`Cancel ${c.title}`}
                        onClick={() => {
                          setCancelError(null);
                          setDialog({ kind: 'cancel', liveClass: c });
                        }}
                      >
                        Cancel class
                      </Button>
                      <MeetingButton
                        meetingUrl={c.meetingUrl}
                        callPath={`/${isAdmin ? 'admin' : 'teacher'}/courses/${id}/live-classes/${c.id}/call`}
                        label={c.inApp ? 'Join class' : 'Open meeting'}
                        title={c.title}
                        prominent={isOnNow(c)}
                      />
                    </>
                  )
                }
              />
            ))}
          </LiveClassList>
        )}
      </Box>

      {data.past.length > 0 ? (
        <Box component="section">
          <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
            Past
          </Typography>
          <LiveClassList label="Past live classes">
            {data.past.map((c) => (
              <LiveClassCard key={c.id} liveClass={c} about={about(c)} />
            ))}
          </LiveClassList>
        </Box>
      ) : null}

      <LiveClassFormDialog
        open={dialog.kind === 'form'}
        liveClass={dialog.kind === 'form' ? dialog.liveClass : null}
        lessons={data.lessons}
        callsAvailable={data.callsAvailable}
        onClose={closeDialog}
        onSubmit={async (input) => {
          const editing = dialog.kind === 'form' ? dialog.liveClass : null;
          if (editing) await liveClassesApi.update(id, editing.id, input);
          else await liveClassesApi.schedule(id, input);
          setNotice(editing ? 'Live class updated.' : 'Live class scheduled.');
          closeDialog();
          refresh();
        }}
      />

      <Dialog open={dialog.kind === 'cancel'} onClose={cancelling ? undefined : closeDialog}>
        <DialogTitle>Cancel this live class?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Students will see {dialog.kind === 'cancel' ? dialog.liveClass.title : 'it'} marked as
            cancelled and can’t join. This can’t be undone.
            {dialog.kind === 'cancel' && !dialog.liveClass.inApp
              ? ' The meeting itself stays open on the service you made it with.'
              : ''}
          </DialogContentText>
          {cancelError ? (
            <ErrorState error={cancelError} title="Could not cancel the live class" />
          ) : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeDialog} disabled={cancelling}>
            Keep it
          </Button>
          <Button
            color="error"
            variant="contained"
            loading={cancelling}
            onClick={() => {
              if (dialog.kind === 'cancel') void cancelClass(dialog.liveClass);
            }}
          >
            Cancel class
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={notice !== null}
        autoHideDuration={5000}
        onClose={(_e, reason) => {
          if (reason !== 'clickaway') setNotice(null);
        }}
      >
        <Alert severity="success" variant="filled" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
