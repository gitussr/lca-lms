/** Dates and times of live classes, always in the reader's own time zone. */

const MINUTE = 60_000;

/** The parts of a class's day, in the reader's language. */
export function formatDay(iso: string): {
  weekday: string;
  date: string;
  month: string;
  full: string;
} {
  const d = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    d.toLocaleDateString(undefined, options);
  return {
    weekday: part({ weekday: 'short' }),
    date: String(d.getDate()),
    month: part({ month: 'short' }),
    full: part({ dateStyle: 'full' }),
  };
}

/** "10:00 – 11:00 AM"; names the days too when the class runs past midnight. */
export function formatTimeRange(startsAt: string, endsAt: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).formatRange(new Date(startsAt), new Date(endsAt));
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export const isOnNow = (c: { startsAt: string; endsAt: string }, now = Date.now()): boolean =>
  Date.parse(c.startsAt) <= now && now < Date.parse(c.endsAt);

export const durationMinutes = (c: { startsAt: string; endsAt: string }): number =>
  Math.round((Date.parse(c.endsAt) - Date.parse(c.startsAt)) / MINUTE);

/** An ISO time as the value of a `datetime-local` input, in local time. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
}

/** The value of a `datetime-local` input as ISO UTC, or `null` if it isn't complete. */
export function fromLocalInput(value: string): string | null {
  const d = new Date(value);
  return value === '' || Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
