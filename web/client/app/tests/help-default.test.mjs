import test from 'node:test';
import assert from 'node:assert/strict';
import { GENERAL_HELP } from '../src/content/messages.ts';
import { sanitizeRichText, richTextToPlainText } from '../src/utils/richtext.ts';

/**
 * The default help text is rendered by both the homepage panel and the Settings
 * page, and must survive the client sanitizer. Losing the common questions (or
 * having them stripped by sanitizing) would quietly empty a panel.
 */

test('the default help includes the common questions', () => {
  const plain = richTextToPlainText(GENERAL_HELP);

  assert.match(plain, /Common questions/);
  assert.match(plain, /Reports are listed newest first/);
  assert.match(plain, /change how often a source is scanned/);
  assert.match(plain, /Forgotten passwords are reset by an administrator/);
});

test('the questions are a real list, not one paragraph', () => {
  assert.match(GENERAL_HELP, /<ul>/);
  const items = GENERAL_HELP.match(/<li>/g) ?? [];
  assert.equal(items.length, 3, 'expected three questions');
});

test('the help explains that summaries, risk levels and tags are AI output', () => {
  const plain = richTextToPlainText(GENERAL_HELP);

  assert.match(plain, /How reports are analysed/);
  for (const field of ['summary', 'risk level', 'tags']) {
    assert.match(plain, new RegExp(field, 'i'), `should mention ${field}`);
  }
  // The reader must be told the output can be wrong, not just that AI made it.
  assert.match(plain, /can be wrong/i);
  assert.match(plain, /check the original document/i);
});

test('sanitizing the default changes nothing', () => {
  // Both surfaces render through `RichText`, which sanitizes again at the point
  // of use; a value that does not survive that would render truncated.
  assert.equal(sanitizeRichText(GENERAL_HELP), GENERAL_HELP);
});

test('no tag outside the allow-list is used', () => {
  // `h3` is NOT allowed by the server's validator, which is why the heading is
  // `<strong>`. Re-introducing a heading would make the default unsaveable.
  const tags = [...GENERAL_HELP.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)/g)].map((m) =>
    m[1].toLowerCase(),
  );
  const allowed = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'a']);
  for (const tag of tags) {
    assert.ok(allowed.has(tag), `<${tag}> is not allowed in a rich-text setting`);
  }
});
