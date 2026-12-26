import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useChat,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useTracks,
  VideoTrack,
  type TrackReference,
} from '@livekit/components-react';
import {
  ConnectionState,
  DisconnectReason,
  RoomEvent,
  Track,
  type Participant,
  type RoomOptions,
} from 'livekit-client';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import type { JoinedClass, StudentCallApi, TeacherCallApi } from '../../../api/live-classes.js';
import {
  CameraIcon,
  CameraOffIcon,
  ChatIcon,
  HandIcon,
  MicIcon,
  MicOffIcon,
  ScreenIcon,
  StudentsIcon,
} from '../../../components/icons.js';
import { messageForError } from '../../../components/ErrorState.js';
import { ChatPanel, PeoplePanel, type CallPerson } from './CallPanels.js';
import type { CallEnd } from './LiveCallPage.js';

/** Sends and receives no more video than the screen shows: many students are on slow connections. */
const ROOM_OPTIONS: RoomOptions = { adaptiveStream: true, dynacast: true };

/** Everything that changes how a person is shown. */
const PERSON_EVENTS = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.ParticipantAttributesChanged,
  RoomEvent.ParticipantPermissionsChanged,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ConnectionStateChanged,
];

function endReason(reason: DisconnectReason | undefined): CallEnd {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return 'left';
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return 'ended';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'elsewhere';
    default:
      return 'lost';
  }
}

export interface CallRoomProps {
  joined: JoinedClass;
  /** What a teacher or admin can do; null for a student. */
  teacher: TeacherCallApi | null;
  student: StudentCallApi;
  onEnd: (reason: CallEnd) => void;
}

export function CallRoom({ joined, teacher, student, onEnd }: CallRoomProps): JSX.Element {
  return (
    <LiveKitRoom
      serverUrl={joined.url}
      token={joined.token}
      options={ROOM_OPTIONS}
      connect
      onDisconnected={(reason) => onEnd(endReason(reason))}
      onError={() => undefined /* A failed connection also ends in onDisconnected or CallView. */}
    >
      <RoomAudioRenderer />
      <CallView title={joined.title} teacher={teacher} student={student} onEnd={onEnd} />
    </LiveKitRoom>
  );
}

const isTeacher = (p: Participant): boolean => p.attributes.role === 'teacher';

function CallView({
  title,
  teacher,
  student,
  onEnd,
}: Omit<CallRoomProps, 'joined'> & { title: string }): JSX.Element {
  const connection = useConnectionState();
  const participants = useParticipants({ updateOnlyOn: PERSON_EVENTS });
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const chat = useChat();
  const tracks = useTracks([Track.Source.ScreenShare, Track.Source.Camera]).filter(
    (t) => !t.publication.isMuted,
  );

  const [panel, setPanel] = useState<'people' | 'chat' | null>(null);
  const [seen, setSeen] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [ending, setEnding] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const connected = connection === ConnectionState.Connected;
  const canSpeak = localParticipant.permissions?.canPublish ?? false;
  const handUp = localParticipant.attributes.hand === 'up';
  const fail = useCallback(
    (err: unknown) => setNotice({ text: messageForError(err), error: true }),
    [],
  );

  // A first connection that never succeeds doesn't raise "disconnected" on its own.
  const everConnected = useRef(false);
  useEffect(() => {
    if (connected) everConnected.current = true;
    if (everConnected.current) return;
    const timer = setTimeout(() => onEnd('lost'), 30_000);
    return () => clearTimeout(timer);
  }, [connected, onEnd]);

  /** Turns a device on or off, explaining a browser's refusal. */
  const device = useCallback(
    async (what: 'microphone' | 'camera' | 'screen', on: boolean): Promise<void> => {
      try {
        if (what === 'microphone') await localParticipant.setMicrophoneEnabled(on);
        else if (what === 'camera') await localParticipant.setCameraEnabled(on);
        else await localParticipant.setScreenShareEnabled(on, { audio: true });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        // Closing the browser's "choose what to share" window is not a problem.
        if (what === 'screen' && name === 'NotAllowedError') return;
        setNotice({
          text:
            name === 'NotAllowedError'
              ? `Your browser is blocking the ${what}. Allow it for this site, then try again.`
              : name === 'NotFoundError'
                ? `No ${what} was found on this device.`
                : `Could not turn on the ${what}. Another app may be using it.`,
          error: true,
        });
      }
    },
    [localParticipant],
  );

  // A teacher starts on air; a student only ever turns devices on by hand.
  const started = useRef(false);
  const isEditor = teacher !== null;
  useEffect(() => {
    if (!connected || !isEditor || started.current) return;
    started.current = true;
    void device('microphone', true).then(() => device('camera', true));
  }, [connected, isEditor, device]);

  const couldSpeak = useRef(false);
  useEffect(() => {
    if (!connected || isEditor || couldSpeak.current === canSpeak) return;
    couldSpeak.current = canSpeak;
    setNotice({
      text: canSpeak
        ? 'You can speak now. Turn on your microphone when you’re ready.'
        : 'You’re listening again.',
      error: false,
    });
  }, [connected, isEditor, canSpeak]);

  // What was written while the chat is open has been seen.
  const messages = chat.chatMessages;
  useEffect(() => {
    if (panel === 'chat') setSeen(messages.length);
  }, [panel, messages.length]);
  const unread = panel === 'chat' ? 0 : messages.length - seen;

  const people: CallPerson[] = participants.map((p) => ({
    id: p.identity,
    name: p.name || 'Unnamed',
    isMe: p.isLocal,
    isTeacher: isTeacher(p),
    canSpeak: p.permissions?.canPublish ?? false,
    micOn: p.isMicrophoneEnabled,
    handUp: p.attributes.hand === 'up',
  }));
  const hands = people.filter((p) => p.handUp).length;

  // The large picture: a shared screen, else a teacher, else whoever is on camera.
  const main =
    tracks.find((t) => t.source === Track.Source.ScreenShare) ??
    tracks.find((t) => isTeacher(t.participant)) ??
    tracks[0];
  const others = tracks.filter((t) => t !== main);

  async function endForEveryone(): Promise<void> {
    if (!teacher) return;
    setEnding(true);
    try {
      await teacher.end();
      onEnd('ended');
    } catch (err) {
      fail(err);
      setEnding(false);
      setConfirmEnd(false);
    }
  }

  return (
    <Box
      sx={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'background.default',
        color: 'text.primary',
      }}
    >
      <Stack
        component="header"
        direction="row"
        spacing={2}
        sx={{ alignItems: 'center', px: 2, py: 1 }}
      >
        <Typography variant="subtitle1" component="h1" noWrap sx={{ flex: 1 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="textSecondary" role="status">
          {connected
            ? `${people.length} in class`
            : connection === ConnectionState.Reconnecting ||
                connection === ConnectionState.SignalReconnecting
              ? 'Reconnecting…'
              : 'Connecting…'}
        </Typography>
      </Stack>

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', px: { xs: 1, sm: 2 }, gap: 2 }}>
        <Stack
          component="main"
          spacing={1}
          // On a phone an open panel takes the picture's place; sound goes on.
          sx={{ flex: 1, minWidth: 0, display: { xs: panel ? 'none' : 'flex', md: 'flex' } }}
        >
          <Box sx={{ flex: 1, minHeight: 0 }}>
            {main ? (
              <Picture track={main} large />
            ) : (
              <Box
                sx={{
                  height: '100%',
                  display: 'grid',
                  placeItems: 'center',
                  borderRadius: 3,
                  bgcolor: 'm3.surfaceContainer',
                  textAlign: 'center',
                  p: 3,
                }}
              >
                <Typography color="textSecondary">
                  {people.some((p) => p.isTeacher)
                    ? 'Nobody is on camera.'
                    : 'Waiting for the teacher to join.'}
                </Typography>
              </Box>
            )}
          </Box>
          {others.length > 0 ? (
            <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', flex: 'none' }}>
              {others.map((t) => (
                <Box
                  key={`${t.participant.identity}-${t.source}`}
                  sx={{ width: { xs: 128, sm: 176 }, aspectRatio: '16 / 9', flex: 'none' }}
                >
                  <Picture track={t} />
                </Box>
              ))}
            </Stack>
          ) : null}
        </Stack>

        {panel === 'people' ? (
          <PeoplePanel
            people={people}
            onClose={() => setPanel(null)}
            onAllow={
              teacher ? (id, allowed) => teacher.setSpeaker(id, allowed).catch(fail) : undefined
            }
          />
        ) : panel === 'chat' ? (
          <ChatPanel
            messages={messages.map((m, i) => ({
              key: m.id ?? String(i),
              name: m.from?.name || 'Unnamed',
              text: m.message,
              isMe: m.from?.isLocal ?? false,
              isTeacher: m.from ? isTeacher(m.from) : false,
            }))}
            onClose={() => setPanel(null)}
            onSend={async (text) => {
              await chat.send(text);
            }}
          />
        ) : null}
      </Box>

      <Stack
        direction="row"
        role="toolbar"
        aria-label="Class controls"
        sx={{
          justifyContent: 'center',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1,
          p: 1.5,
        }}
      >
        {canSpeak ? (
          <>
            <Control
              label={isMicrophoneEnabled ? 'Turn off microphone' : 'Turn on microphone'}
              on={isMicrophoneEnabled}
              onClick={() => void device('microphone', !isMicrophoneEnabled)}
            >
              {isMicrophoneEnabled ? <MicIcon /> : <MicOffIcon />}
            </Control>
            <Control
              label={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
              on={isCameraEnabled}
              onClick={() => void device('camera', !isCameraEnabled)}
            >
              {isCameraEnabled ? <CameraIcon /> : <CameraOffIcon />}
            </Control>
          </>
        ) : null}
        {/* Phones can't share their screen from a browser. */}
        {isEditor && 'getDisplayMedia' in (navigator.mediaDevices ?? {}) ? (
          <Control
            label={isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen'}
            on={isScreenShareEnabled}
            onClick={() => void device('screen', !isScreenShareEnabled)}
          >
            <ScreenIcon />
          </Control>
        ) : null}
        {!isEditor && !canSpeak ? (
          <Control
            label={handUp ? 'Lower hand' : 'Raise hand'}
            on={handUp}
            disabled={!connected}
            onClick={() => void student.setHand(!handUp).catch(fail)}
          >
            <HandIcon />
          </Control>
        ) : null}
        <Control
          label={isEditor && hands > 0 ? `People, ${hands} with a raised hand` : 'People'}
          on={panel === 'people'}
          badge={isEditor ? hands : 0}
          onClick={() => setPanel(panel === 'people' ? null : 'people')}
        >
          <StudentsIcon />
        </Control>
        <Control
          label={unread > 0 ? `Chat, ${unread} new` : 'Chat'}
          on={panel === 'chat'}
          badge={unread}
          onClick={() => setPanel(panel === 'chat' ? null : 'chat')}
        >
          <ChatIcon />
        </Control>
        <Button variant="outlined" color="inherit" onClick={() => onEnd('left')}>
          Leave
        </Button>
        {isEditor ? (
          <Button variant="contained" color="error" onClick={() => setConfirmEnd(true)}>
            End class
          </Button>
        ) : null}
        <StartAudio label="Turn on sound" />
      </Stack>

      <Dialog open={confirmEnd} onClose={() => setConfirmEnd(false)}>
        <DialogTitle>End the class for everyone?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Everyone is sent out, and nobody can join again. To step out yourself, choose Leave
            instead.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmEnd(false)}>Go on teaching</Button>
          <Button color="error" loading={ending} onClick={() => void endForEveryone()}>
            End for everyone
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={notice !== null}
        autoHideDuration={6000}
        onClose={(_e, why) => {
          if (why !== 'clickaway') setNotice(null);
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        <Alert
          severity={notice?.error ? 'error' : 'info'}
          variant="filled"
          onClose={() => setNotice(null)}
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Box>
  );
}

function Control({
  label,
  on,
  badge = 0,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  badge?: number;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          sx={{
            position: 'relative',
            width: 48,
            height: 48,
            bgcolor: on ? 'm3.primaryContainer' : 'm3.surfaceContainerHighest',
            color: on ? 'm3.onPrimaryContainer' : 'm3.onSurface',
            '&:hover': { bgcolor: on ? 'm3.primaryContainer' : 'm3.surfaceContainerHigh' },
          }}
        >
          {children}
          {badge > 0 ? (
            <Box
              component="span"
              aria-hidden="true"
              sx={{
                position: 'absolute',
                top: -2,
                right: -2,
                minWidth: 20,
                height: 20,
                px: 0.5,
                borderRadius: 10,
                bgcolor: 'error.main',
                color: 'error.contrastText',
                fontSize: 12,
                lineHeight: '20px',
                fontWeight: 600,
              }}
            >
              {badge}
            </Box>
          ) : null}
        </IconButton>
      </span>
    </Tooltip>
  );
}

/** One person's camera or screen, with their name. */
function Picture({
  track,
  large = false,
}: {
  track: TrackReference;
  large?: boolean;
}): JSX.Element {
  const { participant, source } = track;
  const screen = source === Track.Source.ScreenShare;
  const name = participant.isLocal ? 'You' : participant.name || 'Unnamed';
  const caption = screen ? `${name === 'You' ? 'Your' : `${name}’s`} screen` : name;
  return (
    <Box
      sx={{
        position: 'relative',
        height: '100%',
        borderRadius: large ? 3 : 2,
        overflow: 'hidden',
        bgcolor: 'common.black',
        '& video': {
          width: '100%',
          height: '100%',
          display: 'block',
          // Never crop a shared screen or the main picture.
          objectFit: screen || large ? 'contain' : 'cover',
          // As in a mirror, for oneself only.
          transform: participant.isLocal && !screen ? 'scaleX(-1)' : undefined,
        },
      }}
    >
      <VideoTrack trackRef={track} aria-label={caption} />
      <Typography
        variant="caption"
        sx={{
          position: 'absolute',
          left: 8,
          bottom: 8,
          px: 1,
          py: 0.25,
          borderRadius: 1,
          bgcolor: 'rgba(0, 0, 0, 0.6)',
          color: 'common.white',
        }}
      >
        {caption}
      </Typography>
    </Box>
  );
}
