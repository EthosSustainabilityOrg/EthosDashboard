/**
 * lib/shift-time.ts
 * Past-shift checks. Shifts may not be created or moved into the past (decided 2026-10-29).
 *
 * WHY THERE ARE TWO CHECKS
 * Shift times are sent from `datetime-local` inputs as bare wall-clock strings with no
 * timezone (e.g. `2026-10-30T10:00`) and stored in a `TIMESTAMP` column without one. Only
 * the browser knows the Lead's timezone, so only the browser can say precisely whether a
 * shift is in the past. The server cannot: it would read the string as UTC and be off by
 * the Lead's offset.
 *
 * So the browser does the precise check (`startsInPast`) and the server does a backstop
 * (`isDefinitelyPast`) that only refuses a time that is past in every timezone. A wall
 * time L is the instant L - offset, and the furthest-behind offset is UTC-12, so L is
 * past everywhere once L + 12h is before now.
 */

const HAS_TIMEZONE = /([zZ]|[+-]\d{2}:?\d{2})$/;
const MAX_BEHIND_UTC_MS = 12 * 60 * 60 * 1000;

/** Browser only. True when a `datetime-local` value is before the current local time. */
export function startsInPast(localDatetime: string): boolean {
  const start = new Date(localDatetime).getTime();
  return Number.isFinite(start) && start < Date.now();
}

/** Server backstop. True only when the wall-clock time is in the past in every timezone. */
export function isDefinitelyPast(wallClock: string): boolean {
  const asUtc = HAS_TIMEZONE.test(wallClock) ? wallClock : `${wallClock}Z`;
  const start = new Date(asUtc).getTime();
  return Number.isFinite(start) && start + MAX_BEHIND_UTC_MS < Date.now();
}

export const PAST_SHIFT_MESSAGE = 'A shift cannot start in the past';
