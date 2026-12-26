/**
 * Date and time helpers for doctor discovery.
 *
 * Calendar dates (YYYY-MM-DD) and weekly schedules are handled in UTC, the
 * same way as the API. Slot timestamps are shown in the visitor's local
 * timezone and the page says so.
 */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Today's UTC calendar date as YYYY-MM-DD. Matches the date rule used by the API. */
export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** True when the value is a real calendar date in YYYY-MM-DD format. */
export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** True when the date is before today's UTC date. */
export function isPastIsoDate(value: string): boolean {
  return isValidIsoDate(value) && value < todayIsoDate();
}

function parseIsoDateAsUtc(value: string): Date | null {
  if (!isValidIsoDate(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!));
}

/** Long readable date, for example "Friday, 25 December 2026". */
export function formatDisplayDate(value: string): string {
  const date = parseIsoDateAsUtc(value);
  if (!date) return value;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** Short date, for example "25 Dec 2026". */
export function formatShortDate(value: string): string {
  const date = parseIsoDateAsUtc(value);
  if (!date) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** Weekday name (UTC) for a YYYY-MM-DD date. */
export function weekdayNameForDate(value: string): string {
  const date = parseIsoDateAsUtc(value);
  if (!date) return '';
  return DAY_NAMES[date.getUTCDay()] ?? '';
}

/** Local calendar date for an ISO timestamp, for example "Fri, 25 Dec 2026". */
export function formatLocalDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** Local date and time for an ISO timestamp. */
export function formatLocalDateTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/** Local time for an ISO timestamp, for example "9:00 am" (depends on browser locale). */
export function formatLocalTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

/** Local time range for two ISO timestamps, for example "9:00 – 9:30 am". */
export function formatLocalTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${time.format(start)} – ${time.format(end)}`;
}

/** Name of the visitor's local timezone, for example "Asia/Kolkata". */
export function localTimeZoneLabel(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local time';
  } catch {
    return 'your local time';
  }
}

/** Short weekday label, for example "Mon". */
export function shortWeekday(dayOfWeek: number): string {
  const name = DAY_NAMES[dayOfWeek] ?? '';
  return name.slice(0, 3);
}

/** Weekdays with an active schedule, ordered Monday to Sunday, for example "Mon, Wed, Fri". */
export function weeklyDaySummary(
  availability: Array<{ dayOfWeek: number; isActive?: boolean }>,
): string {
  const activeDays = new Set<number>();
  for (const slot of availability) {
    if (slot.isActive === false || !DAY_NAMES[slot.dayOfWeek]) continue;
    activeDays.add(slot.dayOfWeek);
  }
  const ordered = [1, 2, 3, 4, 5, 6, 0].filter((day) => activeDays.has(day));
  return ordered.map(shortWeekday).join(', ');
}
