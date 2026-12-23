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
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TablePagination from '@mui/material/TablePagination';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { AccountPage, AccountsApi, ManagedAccount, PasswordLink } from '../../api/accounts.js';
import type { UserStatus } from '../../auth/types.js';
import { ErrorState, messageForError } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { AccountFormDialog } from './AccountFormDialog.js';
import { PasswordLinkDialog } from './PasswordLinkDialog.js';

const PAGE_SIZES = [10, 20, 50];
const SEARCH_DELAY_MS = 300;

const STATUS_LABEL: Record<UserStatus, string> = {
  active: 'Active',
  inactive: 'Inactive',
  pending: 'Pending',
};

function StatusChip({ account }: { account: ManagedAccount }): JSX.Element {
  if (account.archivedAt) return <Chip size="small" label="Archived" variant="outlined" />;
  const color =
    account.status === 'active' ? 'success' : account.status === 'pending' ? 'info' : 'default';
  return <Chip size="small" label={STATUS_LABEL[account.status]} color={color} />;
}

type Dialogs =
  | { kind: 'none' }
  | { kind: 'form'; account: ManagedAccount | null }
  | { kind: 'archive'; account: ManagedAccount };

/** What differs between the student and teacher rosters. */
export interface AccountKind {
  api: AccountsApi;
  /** Lower-case nouns, e.g. `student` / `students`. */
  singular: string;
  plural: string;
}

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * Admin roster of one kind of account — students (F-201) or teachers (F-202):
 * search, status filter, archived toggle, pagination; add / edit in a dialog;
 * activate / deactivate (F-110); archive with confirmation. The server
 * enforces every rule — this page only reflects its answers.
 */
export function AccountsPage({ kind }: { kind: AccountKind }): JSX.Element {
  const { api, singular, plural } = kind;
  const Singular = capitalize(singular);
  const Plural = capitalize(plural);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(0); // MUI pages are 0-based; the API's are 1-based.
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<AccountPage | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<Dialogs>({ kind: 'none' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [issued, setIssued] = useState<{ account: ManagedAccount; link: PasswordLink } | null>(
    null,
  );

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
    api
      .list(
        { q, status: status || undefined, includeArchived, page: page + 1, pageSize },
        controller.signal,
      )
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [api, q, status, includeArchived, page, pageSize, reload]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);

  // F-109: the link is shown once, in a dialog; nothing in the list changes.
  async function issueLink(account: ManagedAccount): Promise<void> {
    setBusyId(`link:${account.id}`);
    try {
      setIssued({ account, link: await api.issuePasswordLink(account.id) });
    } catch (err) {
      setNotice({ text: messageForError(err), error: true });
    } finally {
      setBusyId(null);
    }
  }

  async function act(
    account: ManagedAccount,
    work: () => Promise<unknown>,
    done: string,
  ): Promise<void> {
    setBusyId(account.id);
    try {
      await work();
      setNotice({ text: done });
      refresh();
    } catch (err) {
      setNotice({ text: messageForError(err), error: true });
    } finally {
      setBusyId(null);
    }
  }

  const closeDialog = (): void => setDialog({ kind: 'none' });

  return (
    <Stack spacing={3}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h5" component="h1">
          {Plural}
        </Typography>
        <Button variant="contained" onClick={() => setDialog({ kind: 'form', account: null })}>
          Add {singular}
        </Button>
      </Stack>

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={{ xs: 1.5, sm: 2 }}
        sx={{ alignItems: { sm: 'center' } }}
      >
        <TextField
          label="Search name or email"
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
            setStatus(e.target.value as UserStatus | '');
            setPage(0);
          }}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="">All</MenuItem>
          {(Object.keys(STATUS_LABEL) as UserStatus[]).map((s) => (
            <MenuItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel
          control={
            <Switch
              checked={includeArchived}
              onChange={(e) => {
                setIncludeArchived(e.target.checked);
                setPage(0);
              }}
            />
          }
          label="Show archived"
        />
      </Stack>

      {loadError ? (
        <ErrorState error={loadError} title={`Could not load ${plural}`} onRetry={refresh} />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label={`Loading ${plural}`} />
        </Box>
      ) : (
        <Paper variant="outlined">
          <TableContainer>
            <Table size="small" aria-label={Plural}>
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Email</TableCell>
                  <TableCell>Phone</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <Typography color="textSecondary" sx={{ py: 3, textAlign: 'center' }}>
                        {q || status || includeArchived
                          ? `No ${plural} match these filters.`
                          : `No ${plural} yet. Add the first one.`}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  data.items.map((s) => (
                    <TableRow key={s.id} hover>
                      <TableCell>{s.fullName}</TableCell>
                      <TableCell>{s.email}</TableCell>
                      <TableCell>{s.phone ?? '—'}</TableCell>
                      <TableCell>
                        <StatusChip account={s} />
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {s.archivedAt ? null : (
                          <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                            <Button
                              size="small"
                              onClick={() => setDialog({ kind: 'form', account: s })}
                              aria-label={`Edit ${s.fullName}`}
                            >
                              Edit
                            </Button>
                            {s.status === 'active' ? (
                              <Button
                                size="small"
                                loading={busyId === s.id}
                                aria-label={`Deactivate ${s.fullName}`}
                                onClick={() =>
                                  void act(
                                    s,
                                    () => api.setStatus(s.id, 'inactive'),
                                    `${s.fullName} was deactivated and signed out.`,
                                  )
                                }
                              >
                                Deactivate
                              </Button>
                            ) : s.status === 'inactive' ? (
                              <Button
                                size="small"
                                loading={busyId === s.id}
                                aria-label={`Activate ${s.fullName}`}
                                onClick={() =>
                                  void act(
                                    s,
                                    () => api.setStatus(s.id, 'active'),
                                    `${s.fullName} was activated.`,
                                  )
                                }
                              >
                                Activate
                              </Button>
                            ) : null}
                            {s.status !== 'inactive' ? (
                              <Button
                                size="small"
                                loading={busyId === `link:${s.id}`}
                                aria-label={`Password link for ${s.fullName}`}
                                onClick={() => void issueLink(s)}
                              >
                                Password link
                              </Button>
                            ) : null}
                            <Button
                              size="small"
                              color="error"
                              aria-label={`Archive ${s.fullName}`}
                              onClick={() => setDialog({ kind: 'archive', account: s })}
                            >
                              Archive
                            </Button>
                          </Stack>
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

      <AccountFormDialog
        noun={singular}
        open={dialog.kind === 'form'}
        account={dialog.kind === 'form' ? dialog.account : null}
        onClose={closeDialog}
        onSubmit={async (input) => {
          const editing = dialog.kind === 'form' ? dialog.account : null;
          if (editing) {
            await api.update(editing.id, input);
            setNotice({ text: `${Singular} updated.` });
          } else {
            await api.create(input);
            setNotice({
              text: `${Singular} added. Their account stays pending until they set a password.`,
            });
          }
          closeDialog();
          refresh();
        }}
      />

      <Dialog open={dialog.kind === 'archive'} onClose={closeDialog}>
        <DialogTitle>Archive {singular}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {dialog.kind === 'archive' ? dialog.account.fullName : ''} will be signed out and
            removed from the roster. Their records are kept, and the email address cannot be used
            for a new account.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeDialog}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            loading={dialog.kind === 'archive' && busyId === dialog.account.id}
            onClick={() => {
              if (dialog.kind !== 'archive') return;
              const s = dialog.account;
              void act(s, () => api.archive(s.id), `${s.fullName} was archived.`).then(closeDialog);
            }}
          >
            Archive
          </Button>
        </DialogActions>
      </Dialog>

      <PasswordLinkDialog issued={issued} onClose={() => setIssued(null)} />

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
