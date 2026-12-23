import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ApiError } from '../api/client.js';
import { mySyllabusApi, type StudentSyllabus } from '../api/syllabus.js';
import { ErrorState } from '../components/ErrorState.js';
import { ArrowIcon } from '../components/icons.js';
import { EmptyPanel } from '../components/Panel.js';
import { accentAt } from '../theme/accents.js';
import { Spinner } from '../components/Spinner.js';

/**
 * A student's course (F-604): its subjects, chapters and published lessons.
 * The server decides what is in the tree and whether the student may see it.
 * Each lesson opens its page (F-605).
 */
export function StudentCoursePage(): JSX.Element {
  const { courseId = '' } = useParams();
  const [data, setData] = useState<StudentSyllabus | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    mySyllabusApi
      .get(courseId, controller.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err);
      });
    return () => controller.abort();
  }, [courseId, reload]);

  // Not enrolled, suspended, unpublished or no such course: the server doesn't say which.
  const unavailable = error instanceof ApiError && error.status === 404;

  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to="/" size="small" sx={{ ml: -1 }}>
          ← My courses
        </Button>
        {data ? (
          <Typography variant="h5" component="h1" sx={{ mt: 1 }}>
            {data.course.title}
          </Typography>
        ) : null}
      </Box>

      {unavailable ? (
        <ErrorState
          title="This course isn’t available"
          message="You may not be enrolled in it, or it isn’t open right now. Ask your administrator if you think this is a mistake."
        />
      ) : error ? (
        <ErrorState
          error={error}
          title="Could not load this course"
          onRetry={() => setReload((n) => n + 1)}
        />
      ) : data === null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <Spinner label="Loading course" />
        </Box>
      ) : data.subjects.length === 0 ? (
        <EmptyPanel
          title="This course has no lessons yet."
          hint="Lessons appear here once your teacher publishes them."
        />
      ) : (
        data.subjects.map((subject, i) => (
          <Paper
            key={subject.id}
            variant="outlined"
            component="section"
            sx={{ overflow: 'hidden', pb: 1 }}
          >
            <Typography
              variant="h6"
              component="h2"
              sx={{
                px: 2,
                py: 1.25,
                bgcolor: `accent.${accentAt(i)}.tint`,
                color: `accent.${accentAt(i)}.text`,
              }}
            >
              {subject.title}
            </Typography>
            {subject.chapters.map((chapter) => (
              <Box key={chapter.id} sx={{ mt: 1.5 }}>
                <Typography variant="subtitle2" component="h3" color="textSecondary" sx={{ px: 2 }}>
                  {chapter.title}
                </Typography>
                <Box
                  component="ol"
                  aria-label={`Lessons in ${chapter.title}`}
                  sx={{ listStyle: 'none', m: 0, p: 0, mt: 0.25 }}
                >
                  {chapter.lessons.map((lesson) => (
                    <Box
                      component="li"
                      key={lesson.id}
                      sx={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 2,
                        px: 2,
                        py: 1,
                        '&:hover': { bgcolor: 'action.hover' },
                      }}
                    >
                      {/* The link covers the whole row. */}
                      <Link
                        component={RouterLink}
                        to={`/lessons/${lesson.id}`}
                        color="inherit"
                        underline="none"
                        sx={{
                          overflowWrap: 'anywhere',
                          '&::after': { content: '""', position: 'absolute', inset: 0 },
                        }}
                      >
                        {lesson.title}
                      </Link>
                      <ArrowIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                    </Box>
                  ))}
                </Box>
              </Box>
            ))}
          </Paper>
        ))
      )}
    </Stack>
  );
}
