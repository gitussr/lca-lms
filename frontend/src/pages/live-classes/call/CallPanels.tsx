import { useEffect, useRef, useState } from 'react';
import type { FormEvent, JSX, ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

function Panel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <Paper
      variant="outlined"
      component="aside"
      aria-label={title}
      sx={{
        width: { xs: '100%', md: 340 },
        flex: 'none',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', pl: 2, pr: 1, py: 1 }}
      >
        <Typography variant="h6" component="h2">
          {title}
        </Typography>
        <Button size="small" onClick={onClose}>
          Close
        </Button>
      </Stack>
      {children}
    </Paper>
  );
}

export interface CallPerson {
  id: string;
  name: string;
  isMe: boolean;
  isTeacher: boolean;
  /** Allowed to use microphone and camera. */
  canSpeak: boolean;
  micOn: boolean;
  handUp: boolean;
}

/** Raised hands first, then teachers, then those who can speak, then by name. */
function order(a: CallPerson, b: CallPerson): number {
  const rank = (p: CallPerson): number => (p.handUp ? 0 : p.isTeacher ? 1 : p.canSpeak ? 2 : 3);
  return rank(a) - rank(b) || a.name.localeCompare(b.name);
}

export function PeoplePanel({
  people,
  onAllow,
  onClose,
}: {
  people: CallPerson[];
  /** Only for teachers: let a student speak, or stop them. */
  onAllow?: (id: string, allowed: boolean) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState<string | null>(null);

  async function allow(person: CallPerson): Promise<void> {
    setBusy(person.id);
    await onAllow?.(person.id, !person.canSpeak);
    setBusy(null);
  }

  return (
    <Panel title="People" onClose={onClose}>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, overflowY: 'auto' }}>
        {[...people].sort(order).map((p) => {
          const state = p.handUp
            ? 'Hand raised'
            : p.isTeacher
              ? 'Teacher'
              : p.canSpeak
                ? p.micOn
                  ? 'Speaking'
                  : 'Can speak'
                : 'Listening';
          return (
            <Box
              component="li"
              key={p.id}
              sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 0.75, minHeight: 52 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography noWrap>
                  {p.name}
                  {p.isMe ? ' (you)' : ''}
                </Typography>
                <Typography variant="body2" color={p.handUp ? 'primary' : 'textSecondary'}>
                  {state}
                </Typography>
              </Box>
              {onAllow && !p.isTeacher ? (
                <Button
                  size="small"
                  variant={p.handUp ? 'contained' : 'text'}
                  loading={busy === p.id}
                  aria-label={p.canSpeak ? `Stop ${p.name} from speaking` : `Let ${p.name} speak`}
                  onClick={() => void allow(p)}
                >
                  {p.canSpeak ? 'Stop' : 'Let speak'}
                </Button>
              ) : null}
            </Box>
          );
        })}
      </Box>
    </Panel>
  );
}

export interface CallMessage {
  key: string;
  name: string;
  text: string;
  isMe: boolean;
  isTeacher: boolean;
}

/** The class's chat. It lives only as long as the page: nothing is stored. */
export function ChatPanel({
  messages,
  onSend,
  onClose,
}: {
  messages: CallMessage[];
  onSend: (text: string) => Promise<void>;
  onClose: () => void;
}): JSX.Element {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages.length]);

  async function send(e: FormEvent): Promise<void> {
    e.preventDefault();
    const message = text.trim();
    if (message === '') return;
    setFailed(false);
    setText('');
    try {
      await onSend(message);
    } catch {
      setText(message);
      setFailed(true);
    }
  }

  return (
    <Panel title="Chat" onClose={onClose}>
      <Box
        ref={list}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        sx={{ flex: 1, overflowY: 'auto', px: 2 }}
      >
        {messages.length === 0 ? (
          <Typography variant="body2" color="textSecondary">
            Everyone in the class sees what you write. Messages aren’t kept after the class.
          </Typography>
        ) : (
          messages.map((m) => (
            <Box key={m.key} sx={{ mb: 1.5 }}>
              <Typography variant="body2" color={m.isTeacher ? 'primary' : 'textSecondary'}>
                {m.isMe ? 'You' : m.name}
                {m.isTeacher && !m.isMe ? ' (teacher)' : ''}
              </Typography>
              <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {m.text}
              </Typography>
            </Box>
          ))
        )}
      </Box>
      <Stack
        component="form"
        direction="row"
        spacing={1}
        onSubmit={(e) => void send(e)}
        sx={{ p: 1.5, alignItems: 'flex-start' }}
      >
        <TextField
          size="small"
          fullWidth
          label="Message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={failed}
          helperText={failed ? 'Not sent. Try again.' : undefined}
          slotProps={{ htmlInput: { maxLength: 1000, autoComplete: 'off' } }}
        />
        <Button type="submit" variant="contained" disabled={text.trim() === ''}>
          Send
        </Button>
      </Stack>
    </Panel>
  );
}
