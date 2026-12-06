/**
 * Default user-facing message content.
 *
 * These values are used until the backend supplies settings via
 * `GET /api/settings` (see `src/api/settings.ts`), and remain the fallback if
 * that request fails. TODO: Replace once backend settings are fully implemented
 *
 * The three rich-text settings ("password help", "general help", "contact") are
 * HTML, because an administrator can format them in the settings editor. Only
 * the tags whitelisted in `utils/richtext.ts` survive, and every value is
 * sanitized before it is rendered, so these strings are never trusted markup.
 */

/** Fallback organization name shown in the header. */
export const ORGANIZATION_NAME = 'City of Alexandria';

/** Fallback when a user selects "Forgot password?" on the sign-in form. */
export const PASSWORD_RESET_MESSAGE =
  '<p>To reset your password, contact the administrators.</p>';

/**
 * Fallback text for the help section (the homepage "Help and Information" panel
 * and the settings editor).
 *
 * Includes the common questions as real list markup rather than a hard-coded
 * list in a page, so the whole block is one editable field: an administrator can
 * add their own questions without touching the client. Markup is limited to what
 * `utils/richtext.ts` and `web/server/app/richtext.py` allow (`p`, `br`,
 * `strong`, `em`, `u`, `ul`, `ol`, `li`, `a[href]`) — there is no `h3`, which is
 * why headings here are `<strong>`.
 *
 * Must stay in step with the `general_help` DEFAULT in
 * `data/scripts/init_settings.sql` and the `SEED_REFRESHES` entry in
 * `data/scripts/db_init.py` that upgrades an existing row.
 */
export const GENERAL_HELP =
  '<p>For help using Audit Sector, review the guidance below or contact your administrator.</p>' +
  '<p><strong>How reports are analysed</strong></p>' +
  '<p>Each report is read automatically by an AI model, which writes the summary ' +
  'and assigns the risk level and tags. These can be wrong: the model may miss ' +
  'a finding, overstate severity, or apply a tag that does not fit. Treat them ' +
  'as a starting point and check the original document before relying on them.</p>' +
  '<p><strong>Common questions</strong></p>' +
  '<ul>' +
  '<li>Reports are listed newest first; use the audit report filters to narrow the list.</li>' +
  '<li>To change how often a source is scanned, open a source under Sources &amp; Schedules and choose a frequency.</li>' +
  '<li>Forgotten passwords are reset by an administrator.</li>' +
  '</ul>';

/** Fallback contact text shown in the footer. */
export const CONTACT =
  '<p>Contact us at <a href="mailto:team@auditsector.example">team@auditsector.example</a>.</p>';

