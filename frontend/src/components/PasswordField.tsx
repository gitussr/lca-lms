import { useState } from 'react';
import type { JSX } from 'react';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField, { type TextFieldProps } from '@mui/material/TextField';
import { VisibilityIcon, VisibilityOffIcon } from './icons.js';

export type PasswordFieldProps = Omit<TextFieldProps, 'type'>;

/**
 * M3 outlined text field for a password, with a show/hide toggle (NIST
 * 800-63B §5.1.1.2: let people check what they typed). The toggle's label
 * names the field, so several on one form stay distinguishable to a screen
 * reader.
 */
export function PasswordField(props: PasswordFieldProps): JSX.Element {
  const [visible, setVisible] = useState(false);
  const label = typeof props.label === 'string' ? props.label.toLowerCase() : 'password';
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      slotProps={{
        ...props.slotProps,
        input: {
          endAdornment: (
            <InputAdornment position="end">
              <IconButton
                edge="end"
                aria-label={`Show ${label}`}
                aria-pressed={visible}
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? <VisibilityOffIcon /> : <VisibilityIcon />}
              </IconButton>
            </InputAdornment>
          ),
        },
      }}
    />
  );
}
