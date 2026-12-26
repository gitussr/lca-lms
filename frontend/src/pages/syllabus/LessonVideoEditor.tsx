import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ApiError } from '../../api/client.js';
import { editorVideoUrl, formatFileSize, videosApi, type LessonVideo } from '../../api/videos.js';
import { messageForError } from '../../components/ErrorState.js';
import { Section } from '../../components/Panel.js';
import { VideoPlayer } from '../../components/VideoPlayer.js';

export interface LessonVideoEditorProps {
  chapterId: string;
  lessonId: string;
  lessonTitle: string;
  video: LessonVideo | null;
  readOnly: boolean;
  onChange: (video: LessonVideo | null) => void;
}

function uploadMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'UNSUPPORTED_VIDEO') {
      return 'This file isn’t an MP4 or WebM video. Convert it to MP4, then upload it again.';
    }
    if (err.code === 'PAYLOAD_TOO_LARGE') {
      const max = (err.details as { maxBytes?: number } | undefined)?.maxBytes;
      return max
        ? `This video is too large. The limit is ${formatFileSize(max)}.`
        : 'This video is too large.';
    }
    if (err.code === 'STORAGE_FULL') {
      return 'The server doesn’t have enough space for this video. Tell your administrator.';
    }
  }
  return messageForError(err);
}

/**
 * The lesson's one recorded video (F-701, F-702): upload, watch, replace,
 * remove. Each takes effect at once, apart from the lesson form's Save.
 */
export function LessonVideoEditor({
  chapterId,
  lessonId,
  lessonTitle,
  video,
  readOnly,
  onChange,
}: LessonVideoEditorProps): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  /** The file being sent and how much of it has gone, 0 to 1. */
  const [sending, setSending] = useState<{ name: string; sent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Leaving the page ends the upload; closing the tab asks first.
  useEffect(() => () => upload.current?.abort(), []);
  const busy = sending !== null;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  async function send(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    // So that choosing the same file again counts as a change.
    e.target.value = '';
    if (!file) return;
    const controller = new AbortController();
    upload.current = controller;
    setError(null);
    setSending({ name: file.name, sent: 0 });
    try {
      onChange(
        await videosApi.upload(chapterId, lessonId, file, {
          signal: controller.signal,
          onProgress: (sent) => setSending({ name: file.name, sent }),
        }),
      );
    } catch (err) {
      if (!controller.signal.aborted) setError(uploadMessage(err));
    } finally {
      setSending(null);
    }
  }

  async function remove(): Promise<void> {
    setRemoving(true);
    setError(null);
    try {
      await videosApi.remove(chapterId, lessonId);
      onChange(null);
    } catch (err) {
      setError(messageForError(err));
    } finally {
      setRemoving(false);
      setConfirming(false);
    }
  }

  const percent = Math.floor((sending?.sent ?? 0) * 100);

  return (
    <Section title="Video">
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          {video ? (
            <>
              <Box sx={{ maxWidth: 720 }}>
                <VideoPlayer
                  key={video.id}
                  src={editorVideoUrl(chapterId, lessonId, video.id)}
                  title={lessonTitle}
                />
              </Box>
              <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>
                {video.filename} · {formatFileSize(video.sizeBytes)}
              </Typography>
            </>
          ) : sending ? null : (
            <Typography color="textSecondary">
              {readOnly
                ? 'This lesson has no video.'
                : 'No video yet. Upload an MP4 or WebM file; students see it above the lesson text.'}
            </Typography>
          )}

          {error ? <Alert severity="error">{error}</Alert> : null}

          {sending ? (
            <Box>
              <Typography variant="body2" sx={{ mb: 1, overflowWrap: 'anywhere' }}>
                {percent < 100
                  ? `Uploading ${sending.name}: ${percent}%`
                  : `Finishing ${sending.name}…`}
              </Typography>
              <LinearProgress
                aria-label="Upload progress"
                variant={percent < 100 ? 'determinate' : 'indeterminate'}
                value={percent}
              />
              <Stack direction="row" spacing={2} sx={{ alignItems: 'center', mt: 1 }}>
                <Button size="small" onClick={() => upload.current?.abort()}>
                  Cancel upload
                </Button>
                <Typography variant="body2" color="textSecondary">
                  Keep this page open until it finishes.
                </Typography>
              </Stack>
            </Box>
          ) : readOnly ? null : (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" onClick={() => input.current?.click()}>
                {video ? 'Replace video' : 'Upload video'}
              </Button>
              {video ? (
                <Button color="error" onClick={() => setConfirming(true)}>
                  Remove video
                </Button>
              ) : null}
            </Stack>
          )}
          <input
            ref={input}
            type="file"
            accept="video/mp4,video/webm,.mp4,.m4v,.webm"
            aria-label="Video file"
            hidden
            onChange={(e) => void send(e)}
          />
        </Stack>
      </Paper>

      <Dialog open={confirming} onClose={() => setConfirming(false)} fullWidth maxWidth="xs">
        <DialogTitle>Remove this video?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The file is deleted from the server. To bring it back you would have to upload it again.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button color="error" loading={removing} onClick={() => void remove()}>
            Remove
          </Button>
        </DialogActions>
      </Dialog>
    </Section>
  );
}
