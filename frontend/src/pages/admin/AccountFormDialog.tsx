import { useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { ApiError } from '../../api/client.js';
import type { AccountInput, ManagedAccount } from '../../api/accounts.js';
import { ErrorState } from '../../components/ErrorState.js';

export interface AccountFormDialogProps {
  /** Lower-case noun for the account, e.g. `student` or `teacher`. */
  noun: string;
  open: boolean;
  /** The account being edited, or `null` to create one. */
  account: ManagedAccount | null;
  onClose: () => void;
  /** Sends the form; throws an `ApiError` to show server-side field errors. */
  onSubmit: (input: AccountInput) => Promise<void>;
}

type Field = 'fullName' | 'email' | 'phone';

function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1) + '.';
}

/**
 * Create / edit a student (F-201) or teacher (F-202): name, email, optional phone. The server
 * validates everything; its field errors (including `EMAIL_TAKEN`) are shown
 * under the matching input, anything else in an error panel.
 */
export function AccountFormDialog({
  noun,
  open,
  account,
  onClose,
  onSubmit,
}: AccountFormDialogProps): JSX.Element {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFullName(account?.fullName ?? '');
    setEmail(account?.email ?? '');
    setPhone(account?.phone ?? '');
    setError(null);
  }, [open, account]);

  const fieldError = (field: Field): string | undefined => {
    if (!(error instanceof ApiError)) return undefined;
    const fields =
      error.code === 'EMAIL_TAKEN'
        ? field === 'email'
          ? ['is already used by another account']
          : []
        : error.fieldErrors(field).map((f) => f.message);
    return fields.length > 0 ? fields.map(sentence).join(' ') : undefined;
  };
  const anyFieldError = (['fullName', 'email', 'phone'] as const).some((f) => fieldError(f));

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      // The server checks the email's format as sent, so stray spaces from a paste go first.
      await onSubmit({ fullName, email: email.trim(), phone: phone.trim() === '' ? null : phone });
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const title = account ? `Edit ${noun}` : `Add ${noun}`;
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <form noValidate onSubmit={(e) => void handleSubmit(e)} aria-label={title}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <TextField
              label="Full name"
              name="fullName"
              required
              autoFocus
              fullWidth
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              error={Boolean(fieldError('fullName'))}
              helperText={fieldError('fullName')}
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              label="Email"
              name="email"
              type="email"
              required
              fullWidth
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={Boolean(fieldError('email'))}
              helperText={
                fieldError('email') ??
                (account ? undefined : 'They will sign in with this address.')
              }
              slotProps={{ htmlInput: { maxLength: 254 } }}
            />
            <TextField
              label="Phone (optional)"
              name="phone"
              type="tel"
              fullWidth
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={Boolean(fieldError('phone'))}
              helperText={fieldError('phone') ?? 'Digits, spaces and + ( ) - . only.'}
              slotProps={{ htmlInput: { maxLength: 32 } }}
            />
            {error !== null && !anyFieldError ? (
              <ErrorState error={error} title={`Could not save the ${noun}`} />
            ) : null}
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
            disabled={!fullName.trim() || !email.trim()}
          >
            {account ? 'Save' : `Add ${noun}`}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
