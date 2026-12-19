import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { subjectsApi, type Subject, type SubjectList } from '../../api/syllabus.js';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorState } from '../../components/ErrorState.js';
import { Spinner } from '../../components/Spinner.js';
import { OrderedItemsEditor, type OrderedItemsOps } from './OrderedItemsEditor.js';

/**
 * A course's syllabus editor (F-601: subjects; each links to its chapters,
 * F-602). Shared by admins (any course) and assigned teachers (their
 * courses); the server enforces who may do what and answers 403 otherwise.
 * An archived course is read-only.
 */
export function CourseContentPage(): JSX.Element {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const area = user?.role === 'admin' ? 'admin' : 'teacher';
  const backTo = area === 'admin' ? '/admin/courses' : '/teacher/profile';
  const backLabel = area === 'admin' ? '← Courses' : '← My courses';

  const [data, setData] = useState<SubjectList | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    subjectsApi
      .list(id, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(err);
      });
    return () => controller.abort();
  }, [id, reload]);

  const ops = useMemo<OrderedItemsOps<Subject>>(
    () => ({
      create: (title) => subjectsApi.create(id, title),
      rename: (subjectId, title) => subjectsApi.rename(id, subjectId, title),
      remove: (subjectId) => subjectsApi.remove(id, subjectId),
      reorder: async (ids) => (await subjectsApi.reorder(id, ids)).items,
    }),
    [id],
  );

  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        title="Could not load this course's content"
        onRetry={refresh}
      />
    );
  }
  if (data === null) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <Spinner label="Loading content" />
      </Box>
    );
  }

  const readOnly = data.course.status === 'archived';

  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to={backTo} size="small" sx={{ ml: -1 }}>
          {backLabel}
        </Button>
        <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
          {data.course.title} — content
        </Typography>
        {readOnly ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            This course is archived: its content is kept but can’t be changed.
          </Alert>
        ) : null}
      </Box>

      <OrderedItemsEditor
        noun="subject"
        parentLabel="this course"
        removedFrom={`${data.course.title}’s syllabus, with its chapters`}
        items={data.items}
        readOnly={readOnly}
        titleTakenCode="SUBJECT_TITLE_TAKEN"
        ops={ops}
        onItems={(items) => setData((d) => (d ? { ...d, items } : d))}
        onChanged={refresh}
        extraAction={(s) => (
          <Button
            size="small"
            component={RouterLink}
            to={`/${area}/subjects/${s.id}/chapters`}
            aria-label={`Chapters of ${s.title}`}
          >
            Chapters
          </Button>
        )}
      />
    </Stack>
  );
}
