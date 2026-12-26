import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import {
  courseCallApi,
  myCallApi,
  type JoinedClass,
  type StudentCallApi,
  type TeacherCallApi,
} from '../../../api/live-classes.js';
import { ApiError } from '../../../api/client.js';
import { useAuth } from '../../../auth/useAuth.js';
import { CenteredScreen } from '../../../components/CenteredScreen.js';
import { ErrorState } from '../../../components/ErrorState.js';
import { CallRoom } from './CallRoom.js';

/** Why the call is no longer on screen. */
export type CallEnd = 'left' | 'ended' | 'elsewhere' | 'lost';

const END_TEXT: Record<CallEnd, string> = {
  left: 'You left the class.',
  ended: 'The class has ended.',
  elsewhere: 'You joined this class in another tab or on another device.',
  lost: 'The connection to the class was lost.',
};

/**
 * A live class held in the LMS, full screen. Joining takes a click: browsers
 * only play sound after one, and nobody should be on camera by opening a page.
 */
export function LiveCallPage(): JSX.Element {
  const { id: courseId, liveClassId = '' } = useParams();
  const { user } = useAuth();
  const [joined, setJoined] = useState<JoinedClass | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [end, setEnd] = useState<CallEnd | null>(null);

  // Students come without a course in the address.
  const teacher: TeacherCallApi | null = courseId ? courseCallApi(courseId, liveClassId) : null;
  const student: StudentCallApi = myCallApi(liveClassId);
  const back = courseId
    ? `/${user?.role === 'admin' ? 'admin' : 'teacher'}/courses/${courseId}/live-classes`
    : '/live-classes';

  async function join(): Promise<void> {
    setJoining(true);
    setError(null);
    setEnd(null);
    try {
      setJoined(await (teacher ?? student).join());
    } catch (err) {
      setError(err);
    } finally {
      setJoining(false);
    }
  }

  const onEnd = useCallback((reason: CallEnd) => {
    setJoined(null);
    setEnd(reason);
  }, []);

  if (joined) {
    return <CallRoom joined={joined} teacher={teacher} student={student} onEnd={onEnd} />;
  }

  // Too early, over, cancelled: the server's sentence says which.
  const refused = error instanceof ApiError && error.status === 409 ? error.message : null;
  return (
    <CenteredScreen>
      <Stack spacing={2.5} sx={{ alignItems: 'center', textAlign: 'center', maxWidth: 440 }}>
        <Typography variant="h5" component="h1">
          Live class
        </Typography>
        <Typography color="textSecondary" role={end || refused ? 'status' : undefined}>
          {refused
            ? `${refused}.`
            : end
              ? END_TEXT[end]
              : teacher
                ? 'Your camera and microphone turn on when you join. Your browser may ask for permission first.'
                : 'You join as a listener. To speak, raise your hand in the class.'}
        </Typography>
        {error && !refused ? <ErrorState error={error} title="Could not join the class" /> : null}
        <Stack direction="row" spacing={1.5}>
          <Button component={RouterLink} to={back} color="inherit">
            Back to live classes
          </Button>
          {end === 'ended' ? null : (
            <Button variant="contained" loading={joining} onClick={() => void join()}>
              {end ? 'Join again' : 'Join class'}
            </Button>
          )}
        </Stack>
      </Stack>
    </CenteredScreen>
  );
}
