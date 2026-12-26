import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import type { StudentLiveClass } from '../api/live-classes.js';
import { formatTime } from './live-class-time.js';
import { LiveClassCard, LiveClassList, MeetingButton } from './LiveClassCard.js';

const REFRESH_MS = 60_000;
/** Start asking for the link this long before it is due, in case this device's clock is slow. */
const EARLY_MS = 30 * 60_000;

/** Whether the server's answer may be different within the next minutes. */
function isChanging(c: StudentLiveClass, now: number): boolean {
  if (now >= Date.parse(c.endsAt)) return true;
  return c.status === 'scheduled' && !c.canJoin && now >= Date.parse(c.joinOpensAt) - EARLY_MS;
}

/**
 * Asks for the list again once a minute while a class is about to open or has
 * ended, so the Join button appears without a reload. Otherwise, and while
 * the page is hidden, nothing is sent (low bandwidth).
 */
export function useLiveClassRefresh(
  liveClasses: StudentLiveClass[] | null,
  refresh: () => void,
): void {
  const latest = useRef({ liveClasses, refresh });
  useEffect(() => {
    latest.current = { liveClasses, refresh };
  });
  useEffect(() => {
    const check = (): void => {
      const { liveClasses: list, refresh: run } = latest.current;
      if (!document.hidden && list?.some((c) => isChanging(c, Date.now()))) run();
    };
    const timer = setInterval(check, REFRESH_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
}

/** A student's upcoming live classes (F-803), with Join while the server gives the link. */
export function StudentLiveClassList({
  liveClasses,
}: {
  liveClasses: StudentLiveClass[];
}): JSX.Element {
  return (
    <LiveClassList label="Live classes">
      {liveClasses.map((c) => (
        <LiveClassCard
          key={c.id}
          liveClass={c}
          highlight={c.canJoin}
          about={
            <>
              <Link component={RouterLink} to={`/courses/${c.course.id}`}>
                {c.course.title}
              </Link>
              {c.lesson ? (
                <>
                  {' · '}
                  <Link component={RouterLink} to={`/lessons/${c.lesson.id}`}>
                    {c.lesson.title}
                  </Link>
                </>
              ) : null}
            </>
          }
          actions={
            c.status === 'cancelled' ? null : c.canJoin ? (
              <MeetingButton
                meetingUrl={c.meetingUrl}
                callPath={`/live-classes/${c.id}/call`}
                label="Join"
                title={c.title}
                prominent
              />
            ) : (
              <Typography variant="body2" color="textSecondary">
                You can join from {formatTime(c.joinOpensAt)}
              </Typography>
            )
          }
        />
      ))}
    </LiveClassList>
  );
}
