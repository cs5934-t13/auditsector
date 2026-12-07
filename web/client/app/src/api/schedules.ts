/**
 * Client for `GET /schedules`, `PATCH /schedules/<id>` and
 * `DELETE /schedules/<id>`.
 *
 * The response is validated field by field rather than cast, matching the other
 * API clients in this folder: an unexpected shape raises a `SourceApiError`
 * with a user-facing message instead of letting a bad row reach the table.
 */

import type { ScanFrequency } from '../content/frequencies'

export type ScanStatus = 'ACTIVE' | 'UNSUPPORTED' | 'DISABLED'
export type RunStatus = 'SUCCESS' | 'ERROR' | null

/** Stable failure codes. The server also sends a sentence, so this is optional. */
export type FailureCode =
  | 'UNSUPPORTED_SOURCE'
  | 'SOURCE_UNREADABLE'
  | 'SCAN_TIMEOUT'
  | 'SCAN_FAILED'
  | null

export interface Schedule {
  schedule_id: number
  source_link: string
  scan_frequency: string
  scan_status: ScanStatus
  last_run_at: string | null
  last_run_status: RunStatus
  /**
   * A short sentence explaining the last failure, or `null` after a success.
   *
   * Written for end users: it says what happens next, not which subprocess
   * failed. The server composes it from `last_error_code`.
   */
  last_error: string | null
  /** Machine-readable reason, so the client can vary behaviour without parsing text. */
  last_error_code: FailureCode
  /**
   * The worker's raw message. Administrators only; absent for everyone else.
   *
   * This names interpreter paths and argv, so it is diagnostics, not UI copy.
   */
  last_error_detail?: string | null
  /** True while a scan is in flight. The presence of a start time *is* the flag. */
  is_running: boolean
  /** When the in-flight run began, or `null` when idle. */
  run_started_at: string | null
  /** Reports the source listed, once its index has been parsed. */
  run_total: number | null
  /** PDFs fetched in the current run. */
  run_downloaded: number
  /** Reports committed in the current run. */
  run_processed: number
  next_run_at: string | null
  created_at: string | null
  created_by: number | null
  created_by_username: string | null
  report_count: number
}

export class ScheduleApiError extends Error {
  readonly status?: number
  readonly code?: string

  constructor(message: string, details: { status?: number; code?: string } = {}) {
    super(message)
    this.name = 'ScheduleApiError'
    this.status = details.status
    this.code = details.code
  }
}

interface RequestOptions {
  fetcher?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

const SCAN_STATUSES: readonly ScanStatus[] = ['ACTIVE', 'UNSUPPORTED', 'DISABLED']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

/**
 * An optional nullable string.
 *
 * `last_error_detail` is only sent to administrators, so its absence is valid.
 * Distinguishing "absent" from "present but wrong type" keeps the validator from
 * rejecting a legitimate non-admin payload.
 */
function isOptionalNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || isNullableString(value)
}

function isSchedule(value: unknown): value is Schedule {
  if (!isRecord(value)) return false
  return (
    typeof value.schedule_id === 'number'
    && Number.isSafeInteger(value.schedule_id)
    && value.schedule_id > 0
    && typeof value.source_link === 'string'
    && value.source_link.trim().length > 0
    && typeof value.scan_frequency === 'string'
    && SCAN_STATUSES.includes(value.scan_status as ScanStatus)
    && isNullableString(value.last_run_at)
    && isNullableString(value.last_run_status)
    && isNullableString(value.last_error)
    && isNullableString(value.last_error_code)
    && isOptionalNullableString(value.last_error_detail)
    && typeof value.is_running === 'boolean'
    && isNullableString(value.run_started_at)
    && (value.run_total === null
        || (typeof value.run_total === 'number'
            && Number.isSafeInteger(value.run_total)
            && value.run_total >= 0))
    && typeof value.run_downloaded === 'number'
    && Number.isSafeInteger(value.run_downloaded)
    && value.run_downloaded >= 0
    && typeof value.run_processed === 'number'
    && Number.isSafeInteger(value.run_processed)
    && value.run_processed >= 0
    && isNullableString(value.next_run_at)
    && isNullableString(value.created_at)
    && typeof value.report_count === 'number'
    && Number.isSafeInteger(value.report_count)
    && value.report_count >= 0
  )
}

/** Extracts the error envelope's message and code, when the body is one. */
function errorDetails(body: unknown): { message?: string; code?: string } {
  if (!isRecord(body) || !isRecord(body.error)) return {}
  const { code, message } = body.error
  return {
    message: typeof message === 'string' && message.trim() ? message : undefined,
    code: typeof code === 'string' ? code : undefined,
  }
}

function requestSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export async function fetchSchedules(
  { fetcher = fetch, timeoutMs = 15_000, signal }: RequestOptions = {},
): Promise<Schedule[]> {
  const effective = requestSignal(signal, timeoutMs)
  let response: Response

  try {
    response = await fetcher('/api/schedules', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: effective,
    })
  } catch {
    const message = effective.aborted
      ? 'Loading schedules timed out. Please try again.'
      : 'Could not reach the schedule service.'
    throw new ScheduleApiError(message, { code: 'NETWORK_ERROR' })
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }

  if (!response.ok) {
    const details = errorDetails(body)
    const fallback = response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : 'The schedules could not be loaded.'
    throw new ScheduleApiError(details.message ?? fallback, {
      status: response.status,
      code: details.code,
    })
  }

  if (!isRecord(body) || !Array.isArray(body.data) || !body.data.every(isSchedule)) {
    throw new ScheduleApiError(
      'The server returned an unexpected schedule list.',
      { status: response.status, code: 'UNEXPECTED_RESPONSE' },
    )
  }

  return body.data
}

/**
 * Changes one schedule's scan frequency.
 *
 * Only the frequency is mutable; the source URL identifies the schedule, so
 * moving it is a remove-and-re-add. Resolves with the updated row (the server
 * returns the whole record) so the table can replace it without a reload.
 *
 * Administrator only. A `403` means the session is not an admin, and is
 * surfaced as "only an administrator can change a schedule".
 */
export async function updateSchedule(
  scheduleId: number,
  scanFrequency: ScanFrequency,
  { fetcher = fetch, timeoutMs = 15_000, signal }: RequestOptions = {},
): Promise<Schedule> {
  if (!Number.isSafeInteger(scheduleId) || scheduleId < 1) {
    throw new ScheduleApiError('Invalid schedule.', { code: 'INVALID_SCHEDULE' })
  }

  const effective = requestSignal(signal, timeoutMs)
  let response: Response

  try {
    response = await fetcher(`/api/schedules/${scheduleId}`, {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ scan_frequency: scanFrequency }),
      signal: effective,
    })
  } catch {
    const message = effective.aborted
      ? 'Updating the schedule timed out.'
      : 'Could not reach the schedule service.'
    throw new ScheduleApiError(message, { code: 'NETWORK_ERROR' })
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }

  if (!response.ok) {
    const details = errorDetails(body)
    const fallback = response.status === 403
      ? 'Only an administrator can change a schedule.'
      : response.status === 404
        ? 'That schedule no longer exists.'
        : response.status === 401
          ? 'Your session has expired. Please sign in again.'
          : 'The schedule could not be updated.'
    throw new ScheduleApiError(details.message ?? fallback, {
      status: response.status,
      code: details.code,
    })
  }

  // The server returns the same `{ data: [row] }` envelope as the list so the
  // client can reuse the one validator.
  if (
    !isRecord(body)
    || !Array.isArray(body.data)
    || body.data.length !== 1
    || !isSchedule(body.data[0])
  ) {
    throw new ScheduleApiError(
      'The server returned an unexpected schedule.',
      { status: response.status, code: 'UNEXPECTED_RESPONSE' },
    )
  }

  return body.data[0]
}

/**
 * Deletes one schedule.
 *
 * Resolves on `204`. A `409` means the schedule still has reports and the
 * server refused; that message is surfaced verbatim, because it names the count
 * and explains what the operator must do instead.
 */
export async function deleteSchedule(
  scheduleId: number,
  { fetcher = fetch, timeoutMs = 15_000, signal }: RequestOptions = {},
): Promise<void> {
  if (!Number.isSafeInteger(scheduleId) || scheduleId < 1) {
    throw new ScheduleApiError('Invalid schedule.', { code: 'INVALID_SCHEDULE' })
  }

  const effective = requestSignal(signal, timeoutMs)
  let response: Response

  try {
    response = await fetcher(`/api/schedules/${scheduleId}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: effective,
    })
  } catch {
    const message = effective.aborted
      ? 'Deleting the schedule timed out.'
      : 'Could not reach the schedule service.'
    throw new ScheduleApiError(message, { code: 'NETWORK_ERROR' })
  }

  if (response.status === 204) return

  // A 204 has no body; every other status carries the error envelope when the
  // server could produce one, so an unparseable body is tolerated.
  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }

  const details = errorDetails(body)
  const fallback = response.status === 403
    ? 'Only an administrator can delete a schedule.'
    : response.status === 404
      ? 'That schedule no longer exists.'
      : response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : 'The schedule could not be deleted.'
  throw new ScheduleApiError(details.message ?? fallback, {
    status: response.status,
    code: details.code,
  })
}
