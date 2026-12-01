import assert from 'node:assert/strict'
import test from 'node:test'
import { getSourceUrlError, sourceHost } from '../src/components/sourceUrl.ts'

for (const value of ['', '   ', 'hello', 'example.com', 'ftp://example.com',
  'javascript:alert(1)', 'https:example.com', 'https://', 'https://bad host.com']) {
  test(`rejects ${JSON.stringify(value)}`, () => {
    assert.notEqual(getSourceUrlError(value), '')
  })
}

for (const value of ['http://example.com', 'https://example.com/report.pdf?year=2026#page=1',
  '  https://example.com  ', 'HTTPS://EXAMPLE.COM']) {
  test(`accepts ${JSON.stringify(value)}`, () => {
    assert.equal(getSourceUrlError(value), '')
  })
}

// --- Display host for a stored source URL ---------------------------------

/**
 * `sourceHost` decides what the Source column renders. Returning `null` for a
 * non-http(s) scheme is a safety property, not formatting: the value becomes an
 * anchor href, so a stored `javascript:` URL would execute on click.
 */
for (const value of ['', '   ', 'not a url', 'example.gov', 'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>', 'ftp://example.gov/x.pdf',
  'file:///etc/passwd', 'https://']) {
  test(`sourceHost rejects ${JSON.stringify(value)}`, () => {
    assert.equal(sourceHost(value), null)
  })
}

for (const [value, expected] of [
  ['https://example.gov/report.pdf', 'example.gov'],
  ['http://example.gov', 'example.gov'],
  // `www.` is noise in a narrow column.
  ['https://www.example.gov/reports/fy2026.pdf?year=2026#page=1', 'example.gov'],
  ['  https://example.gov/x  ', 'example.gov'],
  ['HTTPS://EXAMPLE.GOV/x', 'example.gov'],
  // A port is not part of the site's identity to a reader.
  ['https://example.gov:8443/x', 'example.gov'],
]) {
  test(`sourceHost reduces ${JSON.stringify(value)} to ${expected}`, () => {
    assert.equal(sourceHost(value), expected)
  })
}
