/**
 * The live-class rules that need no database (F-801, F-803), so every branch
 * is unit-tested.
 */

export const LIVE_CLASS_STATUSES = ['scheduled', 'cancelled'] as const;
export type LiveClassStatus = (typeof LIVE_CLASS_STATUSES)[number];

export const MIN_DURATION_MINUTES = 5;
export const MAX_DURATION_MINUTES = 480;
export const MAX_MEETING_URL_LENGTH = 2000;
/** A class can be scheduled for "now": this much of a late start is accepted. */
export const LATE_START_MINUTES = 10;
/** Further ahead than this is a mistyped year. */
export const MAX_DAYS_AHEAD = 366;

const MINUTE = 60_000;

export const addMinutes = (date: Date, minutes: number): Date =>
  new Date(date.getTime() + minutes * MINUTE);

/**
 * The link as it is stored, or `null` when it can't be a meeting link. Only
 * https: students click this, so `javascript:` and the like must never get
 * in. Credentials in the URL are refused because `https://zoom.us@evil.example`
 * reads like the wrong site.
 */
export function normalizeMeetingUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  return url.href.length <= MAX_MEETING_URL_LENGTH ? url.href : null;
}

/** What is wrong with a new start time, or `null`. */
export function startTimeProblem(startsAt: Date, now: Date): string | null {
  if (Number.isNaN(startsAt.getTime())) return 'is not a valid date and time';
  if (startsAt < addMinutes(now, -LATE_START_MINUTES)) return 'is in the past';
  if (startsAt > addMinutes(now, MAX_DAYS_AHEAD * 24 * 60)) return 'is more than a year away';
  return null;
}

export interface JoinFacts {
  status: LiveClassStatus;
  startsAt: Date;
  endsAt: Date;
}

/** Whether a student may have the meeting link at `now` (F-803). */
export function isJoinOpen(liveClass: JoinFacts, now: Date, joinMinutes: number): boolean {
  return (
    liveClass.status === 'scheduled' &&
    now >= addMinutes(liveClass.startsAt, -joinMinutes) &&
    now < liveClass.endsAt
  );
}
