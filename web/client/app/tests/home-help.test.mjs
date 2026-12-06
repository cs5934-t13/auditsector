import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * The homepage Help panel must start collapsed and show the organization's
 * configured `general_help` text. Both are cheap to break by accident: a
 * changed `defaultExpanded` or a swapped settings field would silently put a
 * wall of text above every chart.
 *
 * Source-level checks: this repo has no DOM harness, and the properties are
 * visible in the component (and the page's panel order).
 */

const here = dirname(fileURLToPath(import.meta.url));
const panel = readFileSync(
  resolve(here, '../src/components/HomeHelpPanel.tsx'),
  'utf8',
);
const page = readFileSync(resolve(here, '../src/pages/HomePage.tsx'), 'utf8');

test('the help panel starts collapsed', () => {
  assert.match(panel, /useState\(false\)/, 'expanded state must default to false');
  // `defaultExpanded` on an uncontrolled Accordion would override the state.
  assert.doesNotMatch(panel, /defaultExpanded/);
});

test('the panel renders the general help setting', () => {
  assert.match(panel, /useAppSettings\(\)/);
  assert.match(panel, /settings\.generalHelp/);
  assert.match(panel, /<RichText value=\{settings\.generalHelp\}/);
});

test('the panel is labelled and wired for assistive technology', () => {
  assert.match(panel, /aria-labelledby=\{HOME_HELP_HEADING_ID\}/);
  assert.match(panel, /aria-controls="home-help-content"/);
  assert.match(panel, /id="home-help-summary"/);
});

test('help is the first panel after the greeting on the homepage', () => {
  const heading = page.indexOf('Welcome back');
  const help = page.indexOf('<HomeHelpPanel />');
  const firstChart = page.indexOf('<RecentAuditsGrid />');

  assert.ok(heading > 0 && help > 0 && firstChart > 0, 'expected anchors');
  assert.ok(help > heading, 'help must come after the greeting');
  assert.ok(help < firstChart, 'help must come before the first content panel');
});

test('the panel is titled "Help and Information"', () => {
  assert.match(panel, /Help and Information/);
});

test('the panel is wrapped so expanding cannot shift it upward', () => {
  // MUI's Accordion styles `.expanded:first-of-type { margin-top: 0 }`. Left as
  // a bare Stack child it is the first `section` there, so expanding removed the
  // 24px top margin the collapsed panel had and the bar appeared to jump up.
  // The wrapper makes it a non-first-of-type descendant, keeping the margin.
  const helpIndex = page.indexOf('<HomeHelpPanel />');
  const before = page.slice(Math.max(0, helpIndex - 200), helpIndex);
  assert.match(
    before,
    /<Box>/,
    'HomeHelpPanel must be wrapped in a Box to avoid :first-of-type margin reset',
  );
});

test('the title carries a warning-triangle icon', () => {
  // Signals "read this before trusting the AI-generated fields". Decorative, so
  // it must stay aria-hidden — the heading text already names the panel.
  assert.match(panel, /import ErrorOutlineIcon from '@mui\/icons-material\/ErrorOutline'/);
  assert.match(panel, /<ErrorOutlineIcon[^>]*aria-hidden="true"/);
  // The icon must sit with the heading, not somewhere else in the summary.
  const summary = panel.slice(
    panel.indexOf('<AccordionSummary'),
    panel.indexOf('</AccordionSummary>'),
  );
  assert.match(summary, /<ErrorOutlineIcon/);
  assert.match(summary, /Help and Information/);
});
