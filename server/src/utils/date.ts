/**
 * Date helpers for the doctor discovery and slot availability APIs.
 *
 * Calendar dates (for example "2026-12-25") and weekly availability times
 * ("HH:mm") are interpreted in UTC. Slot start and end values are returned as
 * ISO-8601 UTC timestamps; the client converts them to the visitor's local
 * timezone for display.
 */

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Parse a strict YYYY-MM-DD calendar date as UTC midnight. Returns null for invalid dates. */
export function parseIsoDate(value: string): Date | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Format a Date as a YYYY-MM-DD UTC calendar date. */
export function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Start of the UTC day for a date. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Start and end (exclusive) timestamps of a UTC calendar day. */
export function utcDayRange(date: Date): { start: Date; end: Date } {
  const start = startOfUtcDay(date);
  return { start, end: new Date(start.getTime() + MS_PER_DAY) };
}

/** Parse "HH:mm" to minutes since midnight. Returns null for invalid values. */
export function parseTimeToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Convert a slot start minute on a UTC day into an absolute Date. */
export function dateAtUtcMinutes(day: Date, minutes: number): Date {
  return new Date(startOfUtcDay(day).getTime() + minutes * MS_PER_MINUTE);
}
