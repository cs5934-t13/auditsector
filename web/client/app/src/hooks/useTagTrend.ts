import { useCallback, useEffect, useState } from 'react';
import {
  fetchTagTrends,
  TagTrendsApiError,
  type TagTrend,
  type TagTrendInterval,
} from '../api/tagTrends.ts';
import { trendRange } from '../utils/activityRange.ts';

export type TagTrendLoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: TagTrend }
  | { status: 'error'; error: TagTrendsApiError };

/**
 * Loads the tag trend series for one interval and tracks its request state.
 *
 * Separate from `useActivityData` because the tag trend response is a single
 * object (`points` + `tags` + `totals`), not an array of points: the chart needs
 * the series names to color and label lines, so they cannot be inferred from
 * the data alone.
 *
 * Each interval requests a window sized for it (`utils/tagTrendRange.ts`):
 * sending no dates would let the server default to 12 months, which turns
 * "Yearly" into a single point and "Weekly" into 52 cramped ticks.
 *
 * Changing `interval` or `limit` re-requests. `retry` re-issues the same request
 * and puts the state back to `loading` first, so the panel does not show a stale
 * error while the new request is in flight.
 */
export function useTagTrend(
  interval: TagTrendInterval,
  limit: number,
): { state: TagTrendLoadState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<TagTrendLoadState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;

    // Computed inside the effect so a reload picks up "today" rather than a
    // window frozen at first render.
    const { startDate, endDate } = trendRange(interval);

    fetchTagTrends(
      { startDate, endDate, interval, limit },
      { signal: controller.signal },
    )
      .then((data) => {
        if (!ignore) setState({ status: 'ready', data });
      })
      .catch((failure: unknown) => {
        if (ignore || controller.signal.aborted) return;
        setState({
          status: 'error',
          error:
            failure instanceof TagTrendsApiError
              ? failure
              : new TagTrendsApiError('Unable to load tag trends. Please try again.'),
        });
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [interval, limit, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  return { state, retry };
}
