import { useState } from 'react';
import type { FormEvent, JSX, ReactNode } from 'react';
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
import type { SyllabusItem } from '../../api/syllabus.js';
import { messageForError } from '../../components/ErrorState.js';

export interface OrderedItemsOps<T extends SyllabusItem> {
  create: (title: string) => Promise<T>;
  rename: (id: string, title: string) => Promise<T>;
  remove: (id: string) => Promise<void>;
  /** Saves the full new order; resolves to the items as the server now has them. */
  reorder: (ids: string[]) => Promise<T[]>;
}

export interface OrderedItemsEditorProps<T extends SyllabusItem> {
  /** Singular, lower case: "subject", "chapter", "lesson". */
  noun: string;
  /** What the items belong to, for messages: "this course", "this subject". */
  parentLabel: string;
  /** Ends "“X” will be removed from …" in the delete confirmation. */
  removedFrom: string;
  items: T[];
  readOnly: boolean;
  /** The API code for a title already used under this parent. */
  titleTakenCode: string;
  ops: OrderedItemsOps<T>;
  /** Called with the new order after a successful move. */
  onItems: (items: T[]) => void;
  /** Called after any other change (or failure): the page reloads. */
  onChanged: () => void;
  /** One more button for each row (shown read-only too), e.g. a link to its children. */
  extraAction?: (item: T) => ReactNode;
  /** A second line under the title, e.g. a status. */
  secondary?: (item: T) => string;
}

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One level of a syllabus (F-601 subjects, F-602 chapters, F-603 lessons): a titled,
 * explicitly ordered list with add, rename, Move up / Move down (works from
 * the keyboard) and a confirmed delete. The server decides who may do what;
 * `readOnly` only hides the controls.
 */
export function OrderedItemsEditor<T extends SyllabusItem>({
  noun,
  parentLabel,
  removedFrom,
  items,
  readOnly,
  titleTakenCode,
  ops,
  onItems,
  onChanged,
  extraAction,
  secondary,
}: OrderedItemsEditorProps<T>): JSX.Element {
  const Noun = capitalize(noun);
  const [newTitle, setNewTitle] = useState('');
  const [newError, setNewError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<T | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  /** The server's message for the title field, if that is what it refused. */
  function titleError(err: unknown): string | null {
    if (!(err instanceof ApiError)) return null;
    if (err.code === titleTakenCode)
      return `${capitalize(parentLabel)} already has a ${noun} with this title`;
    const [field] = err.fieldErrors('title');
    return field ? `Title ${field.message}` : null;
  }

  const fail = (err: unknown): void => {
    setNotice({ text: messageForError(err), error: true });
    onChanged();
  };

  async function add(e: FormEvent): Promise<void> {
    e.preventDefault();
    setNewError(null);
    setAdding(true);
    try {
      const item = await ops.create(newTitle);
      setNewTitle('');
      setNotice({ text: `Added “${item.title}”.` });
      onChanged();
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
      await ops.rename(renaming.id, renameTitle);
      setRenaming(null);
      onChanged();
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

  async function remove(item: T): Promise<void> {
    setBusy(true);
    try {
      await ops.remove(item.id);
      setDeleting(null);
      setNotice({ text: `Deleted “${item.title}”.` });
      onChanged();
    } catch (err) {
      setDeleting(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function move(index: number, by: -1 | 1): Promise<void> {
    const ids = items.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    setBusy(true);
    try {
      onItems(await ops.reorder(ids));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  // Room on the right for the row's buttons.
  const actionsPadding = readOnly ? (extraAction ? 14 : undefined) : extraAction ? 52 : 40;

  return (
    <>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          {Noun}s
        </Typography>

        {readOnly ? null : (
          <Box
            component="form"
            onSubmit={(e) => void add(e)}
            sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', mb: 2 }}
          >
            <TextField
              label={`New ${noun}`}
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
              Add {noun}
            </Button>
          </Box>
        )}

        {items.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            {readOnly
              ? `${capitalize(parentLabel)} has no ${noun}s.`
              : `No ${noun}s yet. Add the first one above.`}
          </Typography>
        ) : (
          <List aria-label={`${Noun}s`} disablePadding>
            {items.map((item, i) => (
              <ListItem
                key={item.id}
                divider={i < items.length - 1}
                secondaryAction={
                  <Stack direction="row" spacing={0.5}>
                    {extraAction?.(item)}
                    {readOnly ? null : (
                      <>
                        <Button
                          size="small"
                          aria-label={`Move ${item.title} up`}
                          disabled={busy || i === 0}
                          onClick={() => void move(i, -1)}
                        >
                          Up
                        </Button>
                        <Button
                          size="small"
                          aria-label={`Move ${item.title} down`}
                          disabled={busy || i === items.length - 1}
                          onClick={() => void move(i, 1)}
                        >
                          Down
                        </Button>
                        <Button
                          size="small"
                          aria-label={`Rename ${item.title}`}
                          onClick={() => {
                            setRenaming(item);
                            setRenameTitle(item.title);
                            setRenameError(null);
                          }}
                        >
                          Rename
                        </Button>
                        <Button
                          size="small"
                          color="error"
                          aria-label={`Delete ${item.title}`}
                          onClick={() => setDeleting(item)}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </Stack>
                }
                sx={actionsPadding === undefined ? undefined : { pr: actionsPadding }}
              >
                <ListItemText
                  primary={`${item.position}. ${item.title}`}
                  secondary={secondary?.(item)}
                />
              </ListItem>
            ))}
          </List>
        )}
      </Paper>

      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} fullWidth maxWidth="xs">
        <Box component="form" onSubmit={(e) => void rename(e)}>
          <DialogTitle>Rename {noun}</DialogTitle>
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
        <DialogTitle>Delete {noun}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            “{deleting?.title}” will be removed from {removedFrom}. The others keep their order.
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
    </>
  );
}
