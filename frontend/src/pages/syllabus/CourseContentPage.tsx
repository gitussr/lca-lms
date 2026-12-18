import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ApiError } from '../../api/client.js';
import { subjectsApi, type Subject, type SubjectList } from '../../api/syllabus.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState, messageForError } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';

/** The server's message for the title field, if that is what it refused. */
function titleError(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'SUBJECT_TITLE_TAKEN')
    return 'This course already has a subject with this title';
  const [field] = err.fieldErrors('title');
  return field ? `Title ${field.message}` : null;
}

/**
 * A course's syllabus editor (F-601: subjects). Shared by admins (any
 * course) and assigned teachers (their courses); the server enforces who may
 * do what and answers 403 otherwise. Reordering uses Move up / Move down
 * buttons, so it works from the keyboard. An archived course is read-only.
 */
export function CourseContentPage(): JSX.Element {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const backTo = user?.role === 'admin' ? '/admin/courses' : '/teacher/profile';
  const backLabel = user?.role === 'admin' ? '← Courses' : '← My courses';

  const [data, setData] = useState<SubjectList | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [newTitle, setNewTitle] = useState('');
  const [newError, setNewError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Subject | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Subject | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    subjectsApi
      .list(id, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [id, reload]);

  const fail = (err: unknown): void => {
    setNotice({ text: messageForError(err), error: true });
    refresh();
  };

  async function add(e: FormEvent): Promise<void> {
    e.preventDefault();
    setNewError(null);
    setAdding(true);
    try {
      const subject = await subjectsApi.create(id, newTitle);
      setNewTitle('');
      setNotice({ text: `Added “${subject.title}”.` });
      refresh();
    } catch (err) {
      const message = titleError(err);
      if (message) setNewError(message);
      else fail(err);
    } finally {
      setAdding(false);
    }
  }

  async function rename(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!renaming) return;
    setRenameError(null);
    setBusy(true);
    try {
      await subjectsApi.rename(id, renaming.id, renameTitle);
      setRenaming(null);
      refresh();
    } catch (err) {
      const message = titleError(err);
      if (message) setRenameError(message);
      else {
        setRenaming(null);
        fail(err);
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove(subject: Subject): Promise<void> {
    setBusy(true);
    try {
      await subjectsApi.remove(id, subject.id);
      setDeleting(null);
      setNotice({ text: `Deleted “${subject.title}”.` });
      refresh();
    } catch (err) {
      setDeleting(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function move(index: number, by: -1 | 1): Promise<void> {
    if (!data) return;
    const ids = data.items.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    setBusy(true);
    try {
      setData(await subjectsApi.reorder(id, ids));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this course's content"
        onRetry={refresh}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading content" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';
  const subjects = data.items;

  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to={backTo} size="small" sx={{ ml: -1 }}>
          {backLabel}
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data.course.title} — content
        </Typography>
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its content is kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Subjects
        </Typography>

        {readOnly ? null : (
          <Box
            component="form"
            onSubmit={(e) => void add(e)}
            sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mb: 2 }}
          >
            <TextField
              label="New subject"
              size="small"
              value={newTitle}
              onChange={(e) => {
                setNewTitle(e.target.value);
                setNewError(null);
              }}
              error={newError !== null}
              helperText={newError ?? ' '}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              sx={{ flex: 1, maxWidth: 420 }}
            />
            <Button
              type="submit"
              variant="contained"
              loading={adding}
              disabled={newTitle.trim() === ''}
            >
              Add subject
            </Button>
          </Box>
        )}

        {subjects.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            {readOnly
              ? 'This course has no subjects.'
              : 'No subjects yet. Add the first one above.'}
          </Typography>
        ) : (
          <List aria-label="Subjects" disablePadding>
            {subjects.map((s, i) => (
              <ListItem
                key={s.id}
                divider={i < subjects.length - 1}
                secondaryAction={
                  readOnly ? null : (
                    <Stack direction="row" spacing={0.5}>
                      <Button
                        size="small"
                        aria-label={`Move ${s.title} up`}
                        disabled={busy || i === 0}
                        onClick={() => void move(i, -1)}
                      >
                        Up
                      </Button>
                      <Button
                        size="small"
                        aria-label={`Move ${s.title} down`}
                        disabled={busy || i === subjects.length - 1}
                        onClick={() => void move(i, 1)}
                      >
                        Down
                      </Button>
                      <Button
                        size="small"
                        aria-label={`Rename ${s.title}`}
                        onClick={() => {
                          setRenaming(s);
                          setRenameTitle(s.title);
                          setRenameError(null);
                        }}
                      >
                        Rename
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        aria-label={`Delete ${s.title}`}
                        onClick={() => setDeleting(s)}
                      >
                        Delete
                      </Button>
                    </Stack>
                  )
                }
                sx={readOnly ? undefined : { pr: 40 }}
              >
                <ListItemText primary={`${s.position}. ${s.title}`} />
              </ListItem>
            ))}
          </List>
        )}
      </Paper>

      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} fullWidth maxWidth="xs">
        <Box component="form" onSubmit={(e) => void rename(e)}>
          <DialogTitle>Rename subject</DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
              fullWidth
              label="Title"
              value={renameTitle}
              onChange={(e) => {
                setRenameTitle(e.target.value);
                setRenameError(null);
              }}
              error={renameError !== null}
              helperText={renameError ?? ' '}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              sx={{ mt: 1 }}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setRenaming(null)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              loading={busy}
              disabled={renameTitle.trim() === ''}
            >
              Save
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={deleting !== null} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete subject?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            “{deleting?.title}” will be removed from {data.course.title}’s syllabus. The others keep
            their order.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            loading={busy}
            onClick={() => {
              if (deleting) void remove(deleting);
            }}
          >
            Delete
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
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
