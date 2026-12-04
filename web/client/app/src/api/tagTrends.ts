import { isRecord } from './auditRow.ts';

/**
 * Tag trend endpoint.
 *
 * `fetchTagTrends` → `GET /api/tags/over-time`: reports per tag per bucket,
 * with one series per tag, ranked by total reports in the range.
 *
 * Buckets are keyed on `audit_date` (publication), matching the risk chart.
 * `counts` is sparse on the wire — a tag with no reports in a bucket is
 * omitted — so this module densifies it to a number per series. Charts need a
 * value at every x position, and "absent" always means zero here.
 */

/** Intervals the tag trend endpoint accepts (no `DAY`). */
export type TagTrendInterval = 'WEEK' | 'MONTH' | 'YEAR';

/** Interval options, in the order they are offered to the user. */
export const TAG_TREND_INTERVALS: readonly TagTrendInterval[] = [
  'WEEK',
  'MONTH',
  'YEAR',
];

/**
 * Maximum tag series the endpoint will return.
 *
 * Matches `MAX_TREND_LIMIT` on the server and the size of the categorical
 * palette (`content/tagTrend.ts`): past 10 the legend starts reusing colors.
 */
export const MAX_TAG_SERIES = 10;

export interface TagTrendRange {
  /** First day included, `YYYY-MM-DD`. Omit for the server default range. */
  startDate?: string;
  /** Last day included, `YYYY-MM-DD`. Omit for the server default range. */
  endDate?: string;
  interval?: TagTrendInterval;
  /** Number of tag series to request, 1–10. Omit for the server default (8). */
  limit?: number;
}

/** One bucket of the trend, with every series filled in. */
export interface TagTrendPoint {
  /** Bucket start, e.g. `2026-01`. Stable key; use `label` for display. */
  period: string;
  /** Short x-axis label from the server, e.g. `Jan`. */
  label: string;
  /** Distinct reports published in the bucket, tagged or not. */
  total: number;
  /** Tag name → report count for this bucket. Every returned series is present. */
  counts: Record<string, number>;
}

export interface TagTrend {
  /** One entry per bucket, oldest first. */
  points: TagTrendPoint[];
  /** Series names in rank order (most-used first), for stable colors. */
  tags: string[];
  /** Each series' whole-range total; the ranking key. */
  totals: Record<string, number>;
  /**
   * Tags with any reports in the range, before `limit` truncated the list.
   * Equal to `tags.length` when every tag fitted, larger when some were cut.
   */
  available: number;
}

export class TagTrendsApiError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, details: { status?: number; code?: string } = {}) {
    super(message);
    this.name = 'TagTrendsApiError';
    this.status = details.status;
    this.code = details.code;
  }
}

interface RequestOptions {
  fetcher?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isBucketHeader(value: Record<string, unknown>): boolean {
  return (
    typeof value.period === 'string' &&
    value.period.trim().length > 0 &&
    typeof value.label === 'string' &&
    value.label.trim().length > 0
  );
}

/** True when `value` is a plain object whose every value is a non-negative int. */
function isCountMap(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every(isCount);
}

/**
 * One bucket, with its sparse `counts` densified against `tags`.
 *
 * A key in `counts` that is not a requested series is a contract violation:
 * the server echoes its ranking, so the client would otherwise drop it
 * silently.
 */
function parsePoint(value: unknown, tags: readonly string[]): TagTrendPoint | null {
  if (
    !isRecord(value) ||
    !isBucketHeader(value) ||
    !isCount(value.total) ||
    !isCountMap(value.counts)
  ) {
    return null;
  }

  const known = new Set(tags);
  if (Object.keys(value.counts).some((tag) => !known.has(tag))) {
    return null;
  }

  const counts: Record<string, number> = {};
  for (const tag of tags) {
    counts[tag] = value.counts[tag] ?? 0;
  }

  return {
    period: value.period as string,
    label: value.label as string,
    total: value.total,
    counts,
  };
}

/**
 * The whole response: `data`, `tags`, and `totals`, cross-checked so a partial
 * or inconsistent payload is rejected rather than half-charted.
 */
function parseTrend(body: unknown): TagTrend | null {
  if (!isRecord(body) || !Array.isArray(body.data)) return null;

  const tags = body.tags;
  if (
    !Array.isArray(tags) ||
    !tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0) ||
    new Set(tags).size !== tags.length
  ) {
    return null;
  }

  const totals = body.totals;
  if (!isCountMap(totals) || Object.keys(totals).length !== tags.length) {
    return null;
  }
  // `totals` must describe exactly the returned series, or the ranking the
  // chart relies on is unverifiable.
  if (tags.some((tag) => !(tag in totals))) return null;

  // `available` is the untruncated tag count, so it can never be less than the
  // series returned; a smaller value would mean the server truncated after
  // ranking differently than it claims.
  const available = body.available;
  if (!isCount(available) || available < tags.length) return null;

  const points = body.data.map((point) => parsePoint(point, tags));
  if (points.some((point) => point === null)) return null;

  // Buckets must be strictly ascending so a line cannot double back on itself.
  const typed = points as TagTrendPoint[];
  if (!typed.every((point, i) => i === 0 || typed[i - 1].period < point.period)) {
    return null;
  }

  return { points: typed, tags, totals, available };
}

function buildQuery({
  startDate,
  endDate,
  interval,
  limit,
}: TagTrendRange): string {
  const query = new URLSearchParams();
  if (startDate) query.set('start_date', startDate);
  if (endDate) query.set('end_date', endDate);
  if (interval) query.set('interval', interval);
  if (limit != null) query.set('limit', String(limit));
  const suffix = query.toString();
  return suffix ? `?${suffix}` : '';
}

function requestFailure(
  timeout: AbortSignal,
  signal: AbortSignal,
): TagTrendsApiError {
  if (timeout.aborted) {
    return new TagTrendsApiError('Loading tag trends timed out. Please try again.', {
      code: 'REQUEST_TIMEOUT',
    });
  }
  if (signal.aborted) {
    return new TagTrendsApiError('Loading tag trends was cancelled.', {
      code: 'REQUEST_ABORTED',
    });
  }
  return new TagTrendsApiError(
    'Could not reach the report service. Please try again.',
    { code: 'NETWORK_ERROR' },
  );
}

/**
 * Reports per tag per bucket, oldest first.
 *
 * Every bucket in the range comes back, empty ones included, so the caller
 * never fills gaps. Each returned tag is present in every bucket's `counts`
 * (zero where it had none), so series arrays line up with the x axis.
 */
export async function fetchTagTrends(
  range: TagTrendRange = {},
  { fetcher = fetch, timeoutMs = 15_000, signal }: RequestOptions = {},
): Promise<TagTrend> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;

  try {
    if (requestSignal.aborted) throw requestSignal.reason;
    response = await fetcher(`/api/tags/over-time${buildQuery(range)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: requestSignal,
    });
  } catch {
    throw requestFailure(timeout, requestSignal);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (requestSignal.aborted) throw requestFailure(timeout, requestSignal);
    body = null;
  }

  if (!response.ok) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : null;
    const message =
      response.status === 401
        ? 'Sign in to view tag trends.'
        : error && typeof error.message === 'string' && error.message.trim()
          ? error.message
          : 'Unable to load tag trends. Please try again.';
    throw new TagTrendsApiError(message, {
      status: response.status,
      code: error && typeof error.code === 'string' ? error.code : undefined,
    });
  }

  const trend = parseTrend(body);
  if (response.status !== 200 || trend === null) {
    throw new TagTrendsApiError(
      'The report service returned an unexpected response. Please try again.',
      { status: response.status, code: 'UNEXPECTED_RESPONSE' },
    );
  }

  return trend;
}
