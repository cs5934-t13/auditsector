import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * The report page must tell the reader that the risk level, summary and tags are
 * machine-generated. Losing one of these is a silent trust problem, not a
 * cosmetic one, so the three disclaimers are pinned here.
 *
 * A source-text check rather than a render test: this repo has no DOM harness,
 * and the property being protected ("each AI field carries a caveat") is visible
 * in the source.
 */

const here = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(resolve(here, '../src/pages/AuditReportPage.tsx'), 'utf8');

/** Everything inside the `ReportBody` component, where the three fields live. */
function reportBody(source) {
  const start = source.indexOf('function ReportBody');
  assert.ok(start > 0, 'ReportBody not found');
  return source.slice(start);
}

test('the report page imports the disclaimer component', () => {
  assert.match(page, /import AiGeneratedNote from '\.\.\/components\/AiGeneratedNote'/);
});

test('every AI-generated field carries a disclaimer', () => {
  const body = reportBody(page);
  const used = body.match(/<AiGeneratedNote/g) ?? [];
  // risk level (above the panels), summary, tags
  assert.equal(used.length, 3, `expected 3 disclaimers, found ${used.length}`);
});

test('the disclaimers name the fields and admit fallibility', () => {
  const body = reportBody(page).toLowerCase();

  assert.match(body, /risk level is assigned automatically/);
  assert.match(body, /summary is generated automatically/);
  assert.match(body, /tags are assigned automatically/);

  // "may be incorrect" alone is not enough for a summary that omits findings.
  assert.match(body, /may be inaccurate or/);
});

test('the risk disclaimer points the reader at the source document', () => {
  const body = reportBody(page).toLowerCase();
  assert.match(body, /check the original document/);
});

test('a report with no tags shows no tag disclaimer', () => {
  // The note sits inside the `tags.length > 0` branch, so it cannot appear
  // over an empty list.
  const body = reportBody(page);
  const tagsBlock = body.slice(body.indexOf('<DetailTerm>Tags</DetailTerm>'));
  const conditional = tagsBlock.slice(0, tagsBlock.indexOf("No tags"));
  assert.match(conditional, /<AiGeneratedNote/);
});
