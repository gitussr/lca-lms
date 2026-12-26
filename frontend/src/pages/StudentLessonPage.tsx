import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ApiError } from '../api/client.js';
import { myLessonsApi, type StudentLesson } from '../api/syllabus.js';
import { formatFileSize, studentVideoUrl } from '../api/videos.js';
import { ErrorState } from '../components/ErrorState.js';
import { Spinner } from '../components/Spinner.js';
import { VideoPlayer } from '../components/VideoPlayer.js';

/**
 * A student reads a lesson (F-605) and watches its video (F-703), reached from the course page. The body is
 * plain text: rendered as text with its line breaks kept, never as HTML.
 */
export function StudentLessonPage(): JSX.Element {
  const { lessonId = '' } = useParams();
  const [data, setData] = useState<StudentLesson | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    myLessonsApi
      .get(lessonId, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [lessonId, reload]);

  // Unpublished, no longer enrolled or no such lesson: the server doesn't say which.
  const unavailable = error instanceof ApiError && error.status === 404;

  return (
    <Stack spacing={3}>
      <Box>
        <Button
          component={RouterLink}
          to={data ? `/courses/${data.course.id}` : '/'}
          size="small"
          sx={{ ml: -1 }}
        >
          ← {data ? data.course.title : 'My courses'}
        </Button>
        {data ? (
          <>
            <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
              {data.lesson.title}
            </Typography>
            <Typography color="textSecondary">
              {data.subject.title} › {data.chapter.title}
            </Typography>
          </>
        ) : null}
      </Box>

      {unavailable ? (
        <ErrorState
          title="This lesson isn’t available"
          message="It may have been taken down, or you may no longer have access to its course."
        />
      ) : error ? (
        <ErrorState
          error={error}
          title="Could not load this lesson"
          onRetry={() => setReload((n) => n + 1)}
        />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading lesson" />
        </Box>
      ) : (
        <Stack spacing={2} sx={{ maxWidth: 820 }}>
          {data.video ? (
            <Box>
              <VideoPlayer
                key={data.video.id}
                src={studentVideoUrl(data.lesson.id, data.video.id)}
                title={data.lesson.title}
              />
              <Typography variant="body2" color="textSecondary" sx={{ mt: 0.75 }}>
                Watching all of it uses about {formatFileSize(data.video.sizeBytes)} of data.
              </Typography>
            </Box>
          ) : null}
          {data.video && data.lesson.body.trim() === '' ? null : (
            <Paper variant="outlined" component="article" sx={{ p: { xs: 2.5, sm: 4 } }}>
              {data.lesson.body.trim() === '' ? (
                <Typography color="textSecondary">This lesson has no text yet.</Typography>
              ) : (
                <Typography
                  component="div"
                  // Larger than the interface: this is for reading.
                  sx={{
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    fontSize: '1.0625rem',
                    lineHeight: 1.65,
                  }}
                >
                  {data.lesson.body}
                </Typography>
              )}
            </Paper>
          )}
        </Stack>
      )}
    </Stack>
  );
}
