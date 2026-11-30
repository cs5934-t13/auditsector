import { getSourceUrlError } from '../components/sourceUrl.ts'

export type SourceType = 'SINGLE' | 'COLLECTION'

export type SourceFrequency = 'HOURLY' | 'DAILY' | 'WEEKLY' | 'MONTHLY'

export type SavedSource = {
  schedule_id: number
  created_by: number
  source_link: string
  scan_frequency: SourceFrequency
  source_type?: 'COLLECTION'
}

export class SourceApiError extends Error {
  readonly status?: number
  readonly code?: string

  constructor(message: string, details: { status?: number; code?: string } = {}) {
    super(message)
    this.name = 'SourceApiError'
    this.status = details.status
    this.code = details.code
  }
}

type CreateSourceOptions = {
  fetcher?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isSavedSource(value: unknown): value is SavedSource {
  return isRecord(value)
    && typeof value.schedule_id === 'number'
    && Number.isSafeInteger(value.schedule_id) && value.schedule_id > 0
    && typeof value.created_by === 'number'
    && Number.isSafeInteger(value.created_by) && value.created_by > 0
    && typeof value.source_link === 'string' && value.source_link.trim().length > 0
    && typeof value.scan_frequency === 'string'
    && ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY'].includes(value.scan_frequency)
    && (value.source_type === undefined || value.source_type === 'COLLECTION')
}

export async function createSource(
  input: { sourceUrl: string; frequency: SourceFrequency; sourceType?: SourceType },
  { fetcher = fetch, timeoutMs = 15_000, signal }: CreateSourceOptions = {},
): Promise<SavedSource> {
  const validationError = getSourceUrlError(input.sourceUrl)
  if (validationError) throw new SourceApiError(validationError, { code: 'INVALID_SOURCE' })

  if (input.sourceType !== undefined && !['SINGLE', 'COLLECTION'].includes(input.sourceType)) {
    throw new SourceApiError('Type must be SINGLE or COLLECTION.', { code: 'INVALID_SOURCE_TYPE' })
  }
  if (input.sourceType === 'SINGLE') {
    throw new SourceApiError(
      'Single reports are not supported yet. Choose Collection to save a source.',
      { code: 'UNSUPPORTED_SOURCE_TYPE' },
    )
  }

  if (!['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY'].includes(input.frequency)) {
    throw new SourceApiError(
      'Frequency must be HOURLY, DAILY, WEEKLY, or MONTHLY.',
      { code: 'INVALID_FREQUENCY' },
    )
  }

  // Flask determines ownership from the session cookie.
  const query = new URLSearchParams({
    source: input.sourceUrl.trim(),
    frequency: input.frequency,
  })
  if (input.sourceType !== undefined) query.set('type', input.sourceType)
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let response: Response

  try {
    response = await fetcher(`/api/sources?${query}`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: requestSignal,
    })
  } catch {
    const message = timeoutSignal.aborted
      ? 'The request timed out.'
      : requestSignal.aborted
        ? 'The request was cancelled.'
        : 'Could not reach the source service.'
    throw new SourceApiError(`${message} Saving could not be confirmed; check before trying again.`)
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }

  if (!response.ok) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : null
    const code = error && typeof error.code === 'string' ? error.code : undefined
    const fallback = response.status === 404
      ? 'The source endpoint is not available.'
      : response.status === 401 || response.status === 403
        ? 'Your request was not authorized. Please sign in again.'
        : 'The source could not be saved. Please try again later.'
    const message = error && typeof error.message === 'string' && error.message.trim()
      ? error.message
      : fallback
    throw new SourceApiError(message, { status: response.status, code })
  }

  // The contract requires 201 Created and one complete saved-source record.
  if (response.status === 201
    && isRecord(body) && Array.isArray(body.data)
    && body.data.length === 1 && isSavedSource(body.data[0])
    && (input.sourceType === undefined || body.data[0].source_type === input.sourceType)) {
    return body.data[0]
  }

  throw new SourceApiError(
    'The server returned an unexpected response. The source may have been saved; check before trying again.',
    { status: response.status, code: 'UNEXPECTED_RESPONSE' },
  )
}
