/**
 * Date ranges for the activity charts, one per interval.
 *
 * The interval a reader picks implies the window they want: 12 weeks of weekly
 * points, 12 months of monthly points, or 10 years of yearly points. Sending no
 * dates would give the server's default (12 months) for every interval, which
 * makes "Yearly" a single point and "Weekly" 52 cramped ticks.
 *
 * Shared by the tag trend and the published/scan activity charts: all of them
 * bucket on a report date, so the same window rules apply.
 *
 * Pure and dependency-free so it can be unit-tested without a DOM or a clock.
 * Dates are handled in UTC throughout: these are calendar dates, and converting
 * through a local timezone can shift the day for anyone west of Greenwich.
 */

/**
 * Intervals these helpers understand. A superset of what each endpoint accepts
 * (`tagTrendRange` passes only WEEK/MONTH/YEAR; the activity charts offer
 * MONTH/YEAR), so one helper covers both without narrowing callers.
 */
export type TrendInterval = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

/** Buckets each interval shows. */
const SPAN: Record<TrendInterval, number> = {
  // A day view is only ever a few weeks wide before it stops being readable.
  DAY: 14,
  WEEK: 12,
  MONTH: 12,
  // Ten years: council audit archives go back further than five, and yearly
  // buckets are coarse enough that a decade is still only ten x ticks.
  YEAR: 10,
};

/** `YYYY-MM-DD` for a UTC date, without the time part. */
function iso(day: Date): string {
  return day.toISOString().slice(0, 10);
}

/** The UTC "today", so the window does not depend on the caller's timezone. */
function utcToday(today: Date): Date {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
}

/**
 * Inclusive `start_date`/`end_date` for one interval, ending today.
 *
 * - `DAY`: the last `SPAN.DAY` days, including today.
 * - `WEEK`: the Monday `SPAN.WEEK - 1` weeks back, so exactly 12 buckets.
 * - `MONTH`: the first of the month `SPAN.MONTH - 1` months back.
 * - `YEAR`: January 1 of the year `SPAN.YEAR - 1` years back.
 *
 * `today` is injectable so tests are not clock-dependent.
 */
export function trendRange(
  interval: TrendInterval,
  today: Date = new Date(),
): { startDate: string; endDate: string } {
  const end = utcToday(today);

  if (interval === 'DAY') {
    const start = new Date(end);
    start.setUTCDate(end.getUTCDate() - (SPAN.DAY - 1));
    return { startDate: iso(start), endDate: iso(end) };
  }

  if (interval === 'WEEK') {
    // `getUTCDay()` is 0 for Sunday, so Sunday must step 6 days back to Monday.
    const weekday = (end.getUTCDay() + 6) % 7;
    const monday = new Date(end);
    monday.setUTCDate(end.getUTCDate() - weekday);
    const start = new Date(monday);
    start.setUTCDate(monday.getUTCDate() - 7 * (SPAN.WEEK - 1));
    return { startDate: iso(start), endDate: iso(end) };
  }

  if (interval === 'YEAR') {
    return {
      startDate: iso(new Date(Date.UTC(end.getUTCFullYear() - (SPAN.YEAR - 1), 0, 1))),
      endDate: iso(end),
    };
  }

  return {
    startDate: iso(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (SPAN.MONTH - 1), 1))),
    endDate: iso(end),
  };
}
