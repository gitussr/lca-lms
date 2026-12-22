import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { chaptersApi, type Chapter, type ChapterList } from '../../api/syllabus.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { OrderedItemsEditor, type OrderedItemsOps } from './OrderedItemsEditor.js';

/**
 * A subject's chapters (F-602; each links to its lessons, F-603), reached
 * from the course's Content page.
 * Same editor and rules as subjects: admins any course, teachers only their
 * assigned courses (the server resolves the subject to its course and
 * answers 403 otherwise); an archived course is read-only.
 */
export function SubjectChaptersPage(): JSX.Element {
  const { subjectId = '' } = useParams();
  const { user } = useAuth();
  const area = user?.role === 'admin' ? 'admin' : 'teacher';

  const [data, setData] = useState<ChapterList | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    chaptersApi
      .list(subjectId, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [subjectId, reload]);

  const ops = useMemo<OrderedItemsOps<Chapter>>(
    () => ({
      create: (title) => chaptersApi.create(subjectId, title),
      rename: (chapterId, title) => chaptersApi.rename(subjectId, chapterId, title),
      remove: (chapterId) => chaptersApi.remove(subjectId, chapterId),
      reorder: async (ids) => (await chaptersApi.reorder(subjectId, ids)).items,
    }),
    [subjectId],
  );

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this subject's chapters"
        onRetry={refresh}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading chapters" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';

  return (
    <Stack spacing={3}>
      <Box>
        <Button
          component={RouterLink}
          to={`/${area}/courses/${data.course.id}/content`}
          size="small"
          sx={{ ml: -1 }}
        >
          ← {data.course.title} content
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data.subject.title} — chapters
        </Typography>
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its content is kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <OrderedItemsEditor
        noun="chapter"
        parentLabel="this subject"
        removedFrom={`${data.subject.title}, with its lessons`}
        items={data.items}
        readOnly={readOnly}
        titleTakenCode="CHAPTER_TITLE_TAKEN"
        ops={ops}
        onItems={(items) => setData((d) => (d ? { ...d, items } : d))}
        onChanged={refresh}
        extraAction={(c) => (
          <Button
            size="small"
            component={RouterLink}
            to={`/${area}/chapters/${c.id}/lessons`}
            aria-label={`Lessons of ${c.title}`}
          >
            Lessons
          </Button>
        )}
      />
    </Stack>
  );
}
