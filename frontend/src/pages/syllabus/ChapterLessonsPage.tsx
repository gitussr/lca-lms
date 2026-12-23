import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { lessonsApi, type LessonList, type LessonSummary } from '../../api/syllabus.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { LESSON_STATUS_LABEL } from './lesson-status.js';
import { OrderedItemsEditor, type OrderedItemsOps } from './OrderedItemsEditor.js';

/**
 * A chapter's lessons (F-603), reached from the subject's Chapters page.
 * Same editor and rules as chapters; "Open" leads to the lesson's text and
 * its draft / published status. New lessons are drafts.
 */
export function ChapterLessonsPage(): JSX.Element {
  const { chapterId = '' } = useParams();
  const { user } = useAuth();
  const area = user?.role === 'admin' ? 'admin' : 'teacher';

  const [data, setData] = useState<LessonList | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    lessonsApi
      .list(chapterId, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [chapterId, reload]);

  const ops = useMemo<OrderedItemsOps<LessonSummary>>(
    () => ({
      create: (title) => lessonsApi.create(chapterId, title),
      rename: (lessonId, title) => lessonsApi.update(chapterId, lessonId, { title }),
      remove: (lessonId) => lessonsApi.remove(chapterId, lessonId),
      reorder: async (ids) => (await lessonsApi.reorder(chapterId, ids)).items,
    }),
    [chapterId],
  );

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this chapter's lessons"
        onRetry={refresh}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading lessons" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';

  return (
    <Stack spacing={3}>
      <Box>
        <Button
          component={RouterLink}
          to={`/${area}/subjects/${data.subject.id}/chapters`}
          size="small"
          sx={{ ml: -1 }}
        >
          ← {data.subject.title} chapters
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data.chapter.title} — lessons
        </Typography>
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its content is kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <OrderedItemsEditor
        noun="lesson"
        parentLabel="this chapter"
        removedFrom={data.chapter.title}
        items={data.items}
        readOnly={readOnly}
        titleTakenCode="LESSON_TITLE_TAKEN"
        ops={ops}
        onItems={(items) => setData((d) => (d ? { ...d, items } : d))}
        onChanged={refresh}
        secondary={(l) => (
          <Chip
            size="small"
            label={LESSON_STATUS_LABEL[l.status]}
            color={l.status === 'published' ? 'success' : 'info'}
          />
        )}
        extraAction={(l) => (
          <Button
            size="small"
            component={RouterLink}
            to={`/${area}/chapters/${chapterId}/lessons/${l.id}`}
            aria-label={`Open ${l.title}`}
          >
            Open
          </Button>
        )}
      />
    </Stack>
  );
}
