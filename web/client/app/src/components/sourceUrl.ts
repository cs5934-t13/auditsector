export function getSourceUrlError(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return 'Enter a source URL.'

  try {
    const url = new URL(trimmed)
    if (/^https?:\/\//i.test(trimmed) && url.hostname) return ''
  } catch {
    // Invalid addresses receive the same actionable format message below.
  }

  return 'Enter a complete URL starting with http:// or https://.'
}

/**
 * Host to display for a stored source URL, or `null` when it is unusable.
 *
 * Lives here rather than next to the column so it stays dependency-free and
 * testable by the Node runner, like `getSourceUrlError` above.
 *
 * Returning `null` for anything that is not `http(s)` is a safety decision, not
 * tidiness: the value is rendered as an anchor, so a stored `javascript:` or
 * `data:` URL would execute on click. Records are written by the fetcher, but
 * the display should not turn arbitrary text into a live link regardless.
 */
export function sourceHost(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return null
    // `www.` is noise in a narrow column and identical for every page on a site.
    return url.hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}
