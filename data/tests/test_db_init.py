"""Guards the SQL directory resolution that broke database seeding.

`db_init.py` used to hardcode `/sql`. Neither layout has that path:

* the image copies the seed files to `/app/sql` (`WORKDIR /app` +
  `COPY scripts/*.sql ./sql/`);
* the repository keeps `db_init.py` and the `.sql` files side by side in
  `data/scripts/`.

Every run therefore raised FileNotFoundError before executing a single file, so
no seed data — including the tag list — was ever applied. These tests pin the
resolution for both layouts and check that a bad directory fails loudly and
early, before any partial initialization.

No database connection is involved: `init_db` validates the files first.
"""

import shutil
import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"

# Import the script directly; it is not an installed module.
sys.path.insert(0, str(SCRIPTS_DIR))

import db_init  # noqa: E402


def test_repo_layout_resolves_to_the_scripts_directory():
    """Locally the SQL sits beside db_init.py (no nested `sql/`)."""
    assert not (SCRIPTS_DIR / "sql").is_dir(), (
        "unexpected data/scripts/sql — remove it or this test no longer covers "
        "the flat layout"
    )
    assert db_init.resolve_sql_dir() == SCRIPTS_DIR


def test_image_layout_prefers_the_nested_sql_directory(tmp_path):
    """The image nests the files under `<script dir>/sql`."""
    (tmp_path / "sql").mkdir()
    assert db_init._sql_dir_for(tmp_path) == tmp_path / "sql"


def test_flat_layout_falls_back_to_the_script_directory(tmp_path):
    assert db_init._sql_dir_for(tmp_path) == tmp_path


def test_sql_dir_environment_override(tmp_path, monkeypatch):
    monkeypatch.setenv("SQL_DIR", str(tmp_path))
    assert db_init.resolve_sql_dir() == tmp_path


def test_every_seed_file_exists_in_the_repo():
    sql_dir = db_init.resolve_sql_dir()
    missing = [name for name in db_init.SQL_FILES if not (sql_dir / name).is_file()]
    assert not missing, f"SQL_FILES references missing files: {missing}"


def test_tag_seed_is_registered_and_includes_every_tag():
    assert "init_tag_data.sql" in db_init.SQL_FILES

    text = (db_init.resolve_sql_dir() / "init_tag_data.sql").read_text()
    # The client's seed list and this file must not drift apart.
    assert "Credentiality of Employees" in text

    # Every seeded tuple carries a name, an inclusion rule and a boundary, so
    # the count of name literals equals the number of tags.
    seed = seed_rows()
    assert len(seed) == 11
    assert [row[0] for row in seed][-1] == "Credentiality of Employees"


def seed_rows():
    """Parses the `(name, description, boundary)` tuples out of the seed file.

    Kept deliberately simple: the file is machine-generated-ish SQL with one
    tuple per tag, so a regex over the quoted strings is enough and avoids
    pulling in an SQL parser.
    """
    import re

    text = (db_init.resolve_sql_dir() / "init_tag_data.sql").read_text()
    body = text.split("VALUES", 1)[1].split("AS new", 1)[0]
    tuples = re.findall(
        r"\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*\)",
        body,
    )
    return [tuple(value.replace("''", "'") for value in row) for row in tuples]


def test_every_seed_tag_has_a_description_and_a_boundary():
    for name, description, boundary in seed_rows():
        assert description.strip(), f"{name} has no description"
        assert boundary.strip(), f"{name} has no boundary"


def test_seed_refreshes_existing_rows():
    """`INSERT IGNORE` would skip the 11 tags a live database already has."""
    raw = (db_init.resolve_sql_dir() / "init_tag_data.sql").read_text()
    # Comments legitimately discuss the old behaviour, so strip them before
    # asserting on the statement itself.
    statements = "\n".join(
        line for line in raw.splitlines() if not line.lstrip().startswith("--")
    )

    assert "ON DUPLICATE KEY UPDATE" in statements
    updates = statements.split("ON DUPLICATE KEY UPDATE", 1)[1]
    assert "description" in updates
    assert "boundary" in updates
    # The statement must not skip an existing row, or the rule never lands.
    assert "IGNORE" not in statements.upper()


def test_late_columns_cover_the_tag_rule():
    """A legacy `tags` table gains both rule columns before the seed runs."""
    columns = {(table, column) for table, column, _ in db_init.LATE_COLUMNS}
    assert ("tags", "description") in columns
    assert ("tags", "boundary") in columns


def test_late_columns_cover_the_contact_setting():
    """`init_settings.sql` is CREATE TABLE IF NOT EXISTS, so a legacy
    `app_settings` table needs `contact` added explicitly."""
    columns = {(table, column) for table, column, _ in db_init.LATE_COLUMNS}
    assert ("app_settings", "contact") in columns


def test_fetch_status_enum_is_widened_to_allow_failed():
    """A new status needs a MODIFY, not an ADD: `CREATE TABLE IF NOT EXISTS`
    leaves an existing ENUM's value list untouched, so a legacy database would
    reject the `FAILED` receipt the pipeline writes."""
    widened = {(table, column): definition for table, column, definition
               in db_init.WIDENED_ENUMS}
    definition = widened[("fetches", "status")]
    assert "FAILED" in definition
    # The older values must survive, or existing receipts become invalid.
    assert "DOWNLOADED" in definition
    assert "PROCESSED" in definition


def test_widened_enums_list_does_not_duplicate_late_columns():
    """One owner per column. Registering it in both places would issue an ADD
    and a MODIFY for the same column on every startup."""
    added = {(table, column) for table, column, _ in db_init.LATE_COLUMNS}
    widened = {(table, column) for table, column, _ in db_init.WIDENED_ENUMS}
    assert not (added & widened), added & widened


def test_widen_enums_skips_a_column_that_already_allows_every_value():
    """Startup must not issue a table rewrite on every run."""
    cur = MagicMock()
    cur.fetchone.side_effect = [
        {"x": 1},
        {"COLUMN_TYPE": "enum('DOWNLOADED','PROCESSED','FAILED')"},
    ]
    db_init._widen_enums(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert not any("MODIFY" in statement for statement in statements), statements


def test_widen_enums_ignores_case_and_attribute_differences():
    """Only the value *set* matters, not how MySQL happens to print the type."""
    cur = MagicMock()
    cur.fetchone.side_effect = [
        {"x": 1},
        {"COLUMN_TYPE": "enum('downloaded','processed','failed')"},
    ]
    db_init._widen_enums(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert not any("MODIFY" in statement for statement in statements), statements


def test_widen_enums_modifies_an_older_definition():
    cur = MagicMock()
    cur.fetchone.side_effect = [
        {"x": 1},
        {"COLUMN_TYPE": "enum('DOWNLOADED','PROCESSED')"},
    ]
    db_init._widen_enums(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert any("MODIFY" in statement and "FAILED" in statement
               for statement in statements), statements


def test_widen_enums_adds_the_column_when_it_is_wholly_absent():
    cur = MagicMock()
    cur.fetchone.side_effect = [{"x": 1}, None]
    db_init._widen_enums(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert any("ADD COLUMN" in statement and "FAILED" in statement
               for statement in statements), statements


def test_widen_enums_ignores_a_missing_table():
    cur = MagicMock()
    cur.fetchone.return_value = None
    db_init._widen_enums(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert not any("MODIFY" in statement for statement in statements), statements


def test_unique_report_url_index_is_required():
    """A report URL identifies a report; losing a receipt must not duplicate it."""
    indexes = {(table, index) for table, index, _, _ in db_init.REQUIRED_INDEXES}
    assert ("audit_headers", "idx_audit_url_unique") in indexes


def test_index_is_skipped_when_the_table_already_holds_duplicates():
    """`ADD UNIQUE` would abort the whole init on existing duplicate URLs, so
    the migration reports the problem and leaves the data alone."""
    cur = MagicMock()
    # Table exists, index absent, then the duplicate count query.
    cur.fetchone.side_effect = [{"x": 1}, None, {"groups_found": 2}]
    db_init._add_missing_indexes(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert not any("ADD UNIQUE" in statement for statement in statements), statements


def test_index_is_added_with_a_prefix_for_the_text_column():
    cur = MagicMock()
    cur.fetchone.side_effect = [{"x": 1}, None, {"groups_found": 0}]
    db_init._add_missing_indexes(cur)  # pylint: disable=protected-access

    statements = [call.args[0] for call in cur.execute.call_args_list]
    assert any(
        "ADD UNIQUE INDEX" in statement and "audit_url`(255)" in statement
        for statement in statements
    ), statements


def test_missing_files_raise_before_connecting(tmp_path):
    """A bad directory fails with one clear error, not a partial initialization."""
    with pytest.raises(FileNotFoundError) as raised:
        db_init.init_db(tmp_path)

    message = str(raised.value)
    # Names the directory and a missing file, and explains the cause.
    assert str(tmp_path) in message
    assert "init_users.sql" in message
    assert "Containerfile" in message


def test_nested_layout_passes_validation(tmp_path, monkeypatch):
    """The packaged layout is accepted, and validation happens before connecting."""
    sql_dir = tmp_path / "sql"
    sql_dir.mkdir()
    for name in db_init.SQL_FILES:
        shutil.copy(SCRIPTS_DIR / name, sql_dir / name)

    def stop_before_connecting(*args, **kwargs):
        raise SystemExit("reached connect_db")

    monkeypatch.setattr(db_init, "connect_db", stop_before_connecting)

    # No FileNotFoundError: the files were found, so it proceeded to connect.
    with pytest.raises(SystemExit):
        db_init.init_db(sql_dir)


def test_tag_seed_is_not_gated_on_dummy_data():
    """Schema and tag seeds run for every deployment; demo users do not."""
    assert "init_tag_data.sql" in db_init.SQL_FILES
    assert "init_audits.sql" in db_init.SQL_FILES


def test_sql_files_are_exactly_the_shipped_seed_files():
    """Pins the list, because a missing comma is invisible to `in` checks.

    Two adjacent string literals in a Python list concatenate at parse time, so
    ``"init_scan_runs.sql"\n"init_audits.sql"`` silently becomes one bogus
    filename. The `in`-based assertions above still passed for tag_data, and the
    failure only surfaced at pod startup as a FileNotFoundError that aborted
    *every* seed file — including the LATE_COLUMNS pass that adds
    `schedules.source_type`. Comparing the full list makes that a unit failure.
    """
    assert db_init.SQL_FILES == [
        "init_users.sql",
        "init_schedules.sql",
        "init_scan_runs.sql",
        "init_audits.sql",
        "init_tag_data.sql",
        "init_settings.sql",
        "init_fetches.sql",
    ]


def test_no_sql_file_name_is_a_concatenation_of_two_files():
    """Every entry must be a real `.sql` file, not two names glued together."""
    for name in db_init.SQL_FILES:
        assert name.count(".sql") == 1, f"{name!r} looks concatenated"
        assert name.endswith(".sql"), name



def test_seed_refresh_includes_the_common_questions():
    """A DEFAULT only reaches rows that do not exist yet; the settings row is
    created once, so an existing deployment needs an explicit refresh."""
    refreshes = {(table, column): (match, new) for table, column, match, new
                 in db_init.SEED_REFRESHES}
    match, new = refreshes[("app_settings", "general_help")]

    assert "Common questions" in new
    assert "<ul>" in new and new.count("<li>") == 3
    # The match must be the previous text, or the migration would never fire.
    assert match != new
    assert "Common questions" not in match


def test_seed_refresh_only_touches_untouched_rows():
    """An administrator's own help text must never be overwritten."""
    cur = MagicMock()
    # Table exists (fetchone), and the column probe uses fetchall.
    cur.fetchone.return_value = {"x": 1}
    cur.fetchall.return_value = [{"COLUMN_NAME": "general_help"}]

    db_init._refresh_seeded_values(cur)  # pylint: disable=protected-access

    update = next(
        call for call in cur.execute.call_args_list
        if "UPDATE" in call.args[0]
    )
    sql, params = update.args
    replacement, match = params
    # Exact-match guard: the WHERE clause compares the old seed value.
    assert "WHERE `general_help` = %s" in " ".join(sql.split())
    assert match.startswith("<p>For help using Audit Sector")
    assert params[0] != match


def test_seed_refresh_is_a_no_op_without_the_table():
    cur = MagicMock()
    cur.fetchone.return_value = None

    db_init._refresh_seeded_values(cur)  # pylint: disable=protected-access

    assert not any("UPDATE" in call.args[0] for call in cur.execute.call_args_list)
