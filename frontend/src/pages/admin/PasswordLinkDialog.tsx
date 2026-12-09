import { useState } from 'react';
import type { JSX } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { setPasswordUrl, type ManagedAccount, type PasswordLink } from '../../api/accounts.js';

export interface PasswordLinkDialogProps {
  /** The account and its freshly issued link, or `null` when closed. */
  issued: { account: ManagedAccount; link: PasswordLink } | null;
  onClose: () => void;
}

const formatExpiry = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Shows a set-password link (F-109) once, for the admin to copy and hand
 * over. The token is never stored on this side: closing the dialog loses it,
 * and a new link has to be issued.
 */
export function PasswordLinkDialog({ issued, onClose }: PasswordLinkDialogProps): JSX.Element {
  const [copied, setCopied] = useState(false);
  const url = issued ? setPasswordUrl(issued.link.token) : '';
  const pending = issued?.account.status === 'pending';

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard blocked (permissions, insecure context): the field is selectable.
      setCopied(false);
    }
  }

  return (
    <Dialog
      open={issued !== null}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ transition: { onExited: () => setCopied(false) } }}
    >
      <DialogTitle>Set-password link</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText>
            Send this link to <strong>{issued?.account.fullName}</strong>.{' '}
            {pending
              ? 'Their account becomes active once they choose a password.'
              : 'Choosing a new password signs them out on every device.'}
          </DialogContentText>
          <TextField
            label="Link"
            value={url}
            fullWidth
            multiline
            slotProps={{ htmlInput: { readOnly: true, 'aria-readonly': true } }}
            onFocus={(e) => e.target.select()}
          />
          <Alert severity="info" variant="outlined">
            Works once, until {issued ? formatExpiry(issued.link.expiresAt) : ''}. It won&apos;t be
            shown again — issuing a new link cancels this one.
          </Alert>
          {copied ? (
            <Alert severity="success" role="status">
              Link copied.
            </Alert>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Done</Button>
        <Button variant="contained" onClick={() => void copy()}>
          Copy link
        </Button>
      </DialogActions>
    </Dialog>
  );
}
