import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ApiError } from '../../api/client.js';
import {
  lessonsApi,
  MAX_LESSON_BODY_LENGTH,
  type Lesson,
  type LessonDetail,
} from '../../api/syllabus.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { LessonVideoEditor } from './LessonVideoEditor.js';

/**
 * One lesson (F-603): its title, plain text and whether it is published,
 * saved together, and its video (F-701). Reached from the chapter's Lessons page; same access rules.
 */
export function LessonEditorPage(): JSX.Element {
  const { chapterId = '', lessonId = '' } = useParams();
  const { user } = useAuth();
  const area = user?.role === 'admin' ? 'admin' : 'teacher';

  const [data, setData] = useState<LessonDetail | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setLoadError(null);
    lessonsApi
      .get(chapterId, lessonId, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [chapterId, lessonId, reload]);

  const onSaved = useCallback((lesson: Lesson) => setData((d) => (d ? { ...d, lesson } : d)), []);

  const onVideo = useCallback(
    (video: LessonDetail['video']) => setData((d) => (d ? { ...d, video } : d)),
    [],
  );

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this lesson"
        onRetry={() => setReload((n) => n + 1)}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading lesson" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';

  return (
    <Stack spacing={3}>
      <Box>
        <Button
          component={RouterLink}
          to={`/${area}/chapters/${chapterId}/lessons`}
          size="small"
          sx={{ ml: -1 }}
        >
          ← {data.chapter.title} lessons
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data.lesson.title}
        </Typography>
        <Typography color="textSecondary">
          {data.course.title} › {data.subject.title} › {data.chapter.title}
        </Typography>
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its content is kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>
      <LessonForm
        key={data.lesson.id}
        chapterId={chapterId}
        lesson={data.lesson}
        readOnly={readOnly}
        onSaved={onSaved}
      />
      <LessonVideoEditor
        key={`video-${data.lesson.id}`}
        chapterId={chapterId}
        lessonId={data.lesson.id}
        lessonTitle={data.lesson.title}
        video={data.video}
        readOnly={readOnly}
        onChange={onVideo}
      />
    </Stack>
  );
}

interface LessonFormProps {
  chapterId: string;
  /** As last saved. */
  lesson: Lesson;
  readOnly: boolean;
  onSaved: (lesson: Lesson) => void;
}

function LessonForm({ chapterId, lesson, readOnly, onSaved }: LessonFormProps): JSX.Element {
  const [title, setTitle] = useState(lesson.title);
  const [body, setBody] = useState(lesson.body);
  const [published, setPublished] = useState(lesson.status === 'published');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const status = published ? 'published' : 'draft';
  const dirty = title !== lesson.title || body !== lesson.body || status !== lesson.status;

  // Closing or reloading the tab must not silently lose typed text.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function edited(): void {
    setSaved(false);
    setError(null);
  }

  function fieldError(path: 'title' | 'body'): string | null {
    if (!(error instanceof ApiError)) return null;
    if (path === 'title' && error.code === 'LESSON_TITLE_TAKEN') {
      return 'This chapter already has a lesson with this title';
    }
    const [field] = error.fieldErrors(path);
    return field ? `${path === 'title' ? 'Title' : 'Text'} ${field.message}` : null;
  }
  const titleError = fieldError('title');
  const bodyError = fieldError('body');

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      // Only what changed, so a colleague's edit to another field survives.
      const next = await lessonsApi.update(chapterId, lesson.id, {
        ...(title !== lesson.title ? { title } : {}),
        ...(body !== lesson.body ? { body } : {}),
        ...(status !== lesson.status ? { status } : {}),
      });
      setTitle(next.title);
      setBody(next.body);
      setPublished(next.status === 'published');
      setSaved(true);
      onSaved(next);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const locked = readOnly || saving;

  return (
    <Paper variant="outlined" component="form" onSubmit={(e) => void save(e)} sx={{ p: 2 }}>
      <Stack spacing={2}>
        <TextField
          label="Title"
          fullWidth
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            edited();
          }}
          error={titleError !== null}
          helperText={titleError}
          slotProps={{ htmlInput: { maxLength: 200, readOnly: locked } }}
        />
        <TextField
          label="Lesson text"
          fullWidth
          multiline
          minRows={10}
          maxRows={30}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            edited();
          }}
          error={bodyError !== null}
          helperText={bodyError ?? 'Plain text. Line breaks are kept.'}
          slotProps={{ htmlInput: { maxLength: MAX_LESSON_BODY_LENGTH, readOnly: locked } }}
        />
        <Box>
          <FormControlLabel
            control={
              <Switch
                checked={published}
                disabled={locked}
                onChange={(e) => {
                  setPublished(e.target.checked);
                  edited();
                }}
              />
            }
            label="Published"
          />
          <FormHelperText>
            Students can only see published lessons, in a published course.
          </FormHelperText>
        </Box>
        {error !== null && titleError === null && bodyError === null ? (
          <ErrorState error={error} title="Could not save the lesson" />
        ) : null}
        {readOnly ? null : (
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
            <Button
              type="submit"
              variant="contained"
              loading={saving}
              disabled={!dirty || title.trim() === ''}
            >
              Save
            </Button>
            <Typography role="status" color="textSecondary">
              {saved ? 'Saved.' : dirty ? 'Unsaved changes' : ''}
            </Typography>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
