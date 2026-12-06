import os
import re
import time
from pathlib import Path

import pymysql
from pymysql.constants import CLIENT

HOST = os.environ.get("DB_HOST", "")
DB_NAME = os.environ.get("DB_NAME", "auditsector")

SQL_FILES = [
    "init_users.sql",
    "init_schedules.sql",
    "init_scan_runs.sql",
    "init_audits.sql",
    # Runs after init_audits.sql creates the `tags` table. The tag set is seed
    # data, not demo data, so every deployment gets it.
    "init_tag_data.sql",
    "init_settings.sql",
    "init_fetches.sql",
]

if os.environ.get("LOAD_DUMMY_DATA") == "true":
    SQL_FILES.append("init_data.sql")

def connect_db(database=None, retries=30, delay=2):
    for attempt in range(retries):
        try:
            return pymysql.connect(
                host=HOST,
                user="root",
                password=os.environ["MYSQL_ROOT_PASSWORD"],
                database=database,
                cursorclass=pymysql.cursors.DictCursor,
                client_flag=CLIENT.MULTI_STATEMENTS,
            )
        except pymysql.err.OperationalError as e:
            if attempt == retries - 1:
                raise
            time.sleep(delay)


def init_db(sql_dir):
    sql_dir = Path(sql_dir)

    # Fail with one clear message instead of a traceback partway through the
    # seed files, which would leave the database partially initialized.
    missing = [name for name in SQL_FILES if not (sql_dir / name).is_file()]
    if missing:
        raise FileNotFoundError(
            f"Missing SQL files in {sql_dir}: {', '.join(missing)}. "
            "Looked for the copy made by the Containerfile "
            "(COPY scripts/*.sql ./sql/); set SQL_DIR to override."
        )

    # 1. Make sure the database exists
    with connect_db() as conn:
        with conn.cursor() as cur:
            cur.execute(f"CREATE DATABASE IF NOT EXISTS `{DB_NAME}`")
        conn.commit()

    # 2. Run the SQL files inside it
    with connect_db(DB_NAME) as conn:
        with conn.cursor() as cur:
            for name in SQL_FILES:
                # `CREATE TABLE IF NOT EXISTS` never alters an existing table, so
                # a database created before a column was introduced keeps the old
                # shape and this file's INSERT would fail on the unknown column.
                # Apply the late columns before each file, so by the time
                # init_tag_data.sql runs the tags table already has them.
                _add_missing_columns(cur)
                # Same problem one level down: an existing ENUM keeps its value
                # list, so a status added later is rejected on insert.
                _widen_enums(cur)

                cur.execute((sql_dir / name).read_text())
                while cur.nextset():
                    pass

            # After every table exists, so the indexes have somewhere to land.
            _add_missing_indexes(cur)
            # Last: the settings row is created by init_settings.sql, so the
            # seed refresh needs it to exist already.
            _refresh_seeded_values(cur)
        conn.commit()


#: Columns added after the original table definitions. `CREATE TABLE IF NOT
#: EXISTS` never alters an existing table, so these are applied explicitly.
#: Each entry is `(table, column, definition)`; the definition must be safe to
#: add to a populated table (nullable, or NOT NULL with a DEFAULT).
LATE_COLUMNS = [
    # Do not guess the type of older sources. AW-95 marks only explicit requests.
    ("schedules", "source_type", "ENUM('SINGLE', 'COLLECTION') NULL DEFAULT NULL"),
    ("tags", "description", "TEXT NULL"),
    ("tags", "boundary", "TEXT NULL"),
    (
        "app_settings",
        "contact",
        "VARCHAR(2000) NOT NULL "
        "DEFAULT '<p>Contact us at "
        '<a href="mailto:team@auditsector.example">team@auditsector.example</a>'
        ".</p>'",
    ),
    # Existing reports predate these. The server only selects them when present
    # and the client turns an empty URL into "no link", so backfilling with the
    # column default is safe. audit_url has no DEFAULT clause because TEXT
    # columns are backfilled with '' when added as NOT NULL.
    ("audit_headers", "muni", "VARCHAR(255) NOT NULL DEFAULT ''"),
    ("audit_headers", "audit_url", "TEXT NOT NULL"),
    # Lets the worker park a schedule whose source no spider supports instead of
    # retrying it every five minutes. Existing rows are active by default, which
    # matches how they behaved before the column existed.
    (
        "schedules",
        "scan_status",
        "ENUM('ACTIVE', 'UNSUPPORTED', 'DISABLED') NOT NULL DEFAULT 'ACTIVE'",
    ),
    # The worker's reason for a failure, so the UI can report what happened
    # rather than re-deriving support from the URL. The code lets the client
    # choose its own wording; the detail is administrator-only.
    ("schedules", "last_error", "TEXT NULL"),
    (
        "schedules",
        "last_error_code",
        "ENUM('UNSUPPORTED_SOURCE', 'SOURCE_UNREADABLE', 'SCAN_TIMEOUT', "
        "'SCAN_FAILED') NULL",
    ),
    ("schedules", "last_error_detail", "TEXT NULL"),
    # Live progress for the run in flight. A non-NULL `current_run_started_at` is
    # the "scanning" signal, because `last_run_status` only has outcome values.
    ("schedules", "current_run_started_at", "DATETIME NULL"),
    ("schedules", "run_total", "INT UNSIGNED NULL"),
    ("schedules", "run_downloaded", "INT UNSIGNED NOT NULL DEFAULT 0"),
    ("schedules", "run_processed", "INT UNSIGNED NOT NULL DEFAULT 0"),
    # Existing receipts mean "downloaded and processed", which is what the old
    # column implied; the default keeps them suppressing re-downloads.
    # Its value list is *not* managed here: `WIDENED_ENUMS` owns this column so
    # one place defines the final shape.
]

#: ENUM columns that gained values after release. `CREATE TABLE IF NOT EXISTS`
#: and `ADD COLUMN` both leave an existing column's value list alone, so a
#: legacy database would reject the new status. Declared separately from
#: `LATE_COLUMNS` because widening an ENUM is a MODIFY, not an ADD.
#:
#: Each entry is `(table, column, definition)`. The definition is the full
#: column type and must be a superset of the old values, so existing rows stay
#: valid. A missing column is added with the new definition; an existing one is
#: modified only when it does not already allow every new value.
WIDENED_ENUMS = [
    # FAILED records a permanent per-file processing failure, so an unreadable
    # PDF is not re-downloaded and re-run through the AI pipeline on every crawl.
    (
        "fetches",
        "status",
        "ENUM('DOWNLOADED', 'PROCESSED', 'FAILED') NOT NULL DEFAULT 'PROCESSED'",
    ),
]

#: Indexes that must exist, as `(table, index, column, prefix_length)`.
#: A `prefix_length` is required for TEXT/BLOB columns, which cannot be indexed
#: in full. Added by migration because a seed file cannot add an index to a
#: table that already exists.
REQUIRED_INDEXES = [
    # A report URL identifies a report. Without this, losing a `fetches` receipt
    # let the same report be committed twice; the database now refuses it.
    ("audit_headers", "idx_audit_url_unique", "audit_url", 255),
]

#: Values in an ENUM definition, e.g. `ENUM('A','B')` -> `['A', 'B']`.
_ENUM_VALUES = re.compile(r"'((?:[^']|'')*)'")


def _enum_values(definition):
    """The quoted values in an ENUM type string, upper-cased.

    Case-insensitive because MySQL reports the type text as it was written, and
    ENUM matching itself is collation-dependent. Comparing raw text would treat
    `enum('downloaded')` and `ENUM('DOWNLOADED')` as different and rewrite the
    column on every startup.
    """
    return [value.upper() for value in _ENUM_VALUES.findall(definition)]


#: Superseded seed values that should be refreshed on an existing row.
#:
#: Each entry is `(table, column, match_value, new_value)`. The update only fires
#: when the column still holds `match_value` *exactly*, so an administrator's
#: own text is never overwritten. This exists because a DEFAULT only applies to
#: rows that do not exist yet: the settings row is created once, so a change to
#: its seeded text would otherwise only reach fresh deployments.
SEED_REFRESHES = [
    (
        # Match the previous default *exactly*, including the common questions,
        # which were added in the release before this one. A row an
        # administrator has touched will not match, so their text survives.
        "app_settings",
        "general_help",
        "<p>For help using Audit Sector, review the guidance below or contact "
        "your administrator.</p>"
        "<p><strong>Common questions</strong></p>"
        "<ul>"
        "<li>Reports are listed newest first; use the audit report filters to "
        "narrow the list.</li>"
        "<li>To change how often a source is scanned, open a source under "
        "Sources &amp; Schedules and choose a frequency.</li>"
        "<li>Forgotten passwords are reset by an administrator.</li>"
        "</ul>",
        "<p>For help using Audit Sector, review the guidance below or contact "
        "your administrator.</p>"
        "<p><strong>How reports are analysed</strong></p>"
        "<p>Each report is read automatically by an AI model, which writes the "
        "summary and assigns the risk level and tags. These can be wrong: the "
        "model may miss a finding, overstate severity, or apply a tag that does "
        "not fit. Treat them as a starting point and check the original document "
        "before relying on them.</p>"
        "<p><strong>Common questions</strong></p>"
        "<ul>"
        "<li>Reports are listed newest first; use the audit report filters to "
        "narrow the list.</li>"
        "<li>To change how often a source is scanned, open a source under "
        "Sources &amp; Schedules and choose a frequency.</li>"
        "<li>Forgotten passwords are reset by an administrator.</li>"
        "</ul>",
    ),
    # Rows that never received the common questions at all. Listed after the
    # entry above so a row walks forward through both in one startup.
    (
        "app_settings",
        "general_help",
        "<p>For help using Audit Sector, review the guidance below or contact "
        "your administrator.</p>",
        "<p>For help using Audit Sector, review the guidance below or contact "
        "your administrator.</p>"
        "<p><strong>How reports are analysed</strong></p>"
        "<p>Each report is read automatically by an AI model, which writes the "
        "summary and assigns the risk level and tags. These can be wrong: the "
        "model may miss a finding, overstate severity, or apply a tag that does "
        "not fit. Treat them as a starting point and check the original document "
        "before relying on them.</p>"
        "<p><strong>Common questions</strong></p>"
        "<ul>"
        "<li>Reports are listed newest first; use the audit report filters to "
        "narrow the list.</li>"
        "<li>To change how often a source is scanned, open a source under "
        "Sources &amp; Schedules and choose a frequency.</li>"
        "<li>Forgotten passwords are reset by an administrator.</li>"
        "</ul>",
    ),
]


def _refresh_seeded_values(cur):
    """Replaces untouched seed text with its current version.

    An exact-match guard is what makes this safe: the moment someone edits the
    field, the stored value stops matching and this becomes a no-op.

    Entries run in order, so a row still holding the *original* seed can walk
    forward through several superseded versions in one startup.
    """
    for table, column, match, replacement in SEED_REFRESHES:
        cur.execute("SHOW TABLES LIKE %s", (table,))
        if cur.fetchone() is None:
            continue

        if column not in _existing_columns(cur, table):
            continue

        cur.execute(
            f"UPDATE `{table}` SET `{column}` = %s WHERE `{column}` = %s",
            (replacement, match),
        )



def _existing_columns(cur, table):
    """Column names currently on `table` in the active database."""
    cur.execute(
        """
        SELECT COLUMN_NAME
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s;
        """,
        (table,),
    )
    return {row["COLUMN_NAME"] for row in cur.fetchall()}


def _add_missing_columns(cur):
    """Adds any `LATE_COLUMNS` absent from the database.

    Brings a legacy database up to the shape the seed files expect, so an
    existing deployment ends up with the same tag columns as a fresh one.
    """
    for table, column, definition in LATE_COLUMNS:
        cur.execute("SHOW TABLES LIKE %s", (table,))
        if cur.fetchone() is None:
            # Table is created by a seed file that has not run yet, or this is a
            # database this script does not own; leave it alone.
            continue

        if column in _existing_columns(cur, table):
            continue

        cur.execute(f"ALTER TABLE `{table}` ADD COLUMN `{column}` {definition}")


def _column_type(cur, table, column):
    """The current COLUMN_TYPE for one column, or `None` when it is absent."""
    cur.execute(
        """
        SELECT COLUMN_TYPE
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = %s
          AND COLUMN_NAME = %s;
        """,
        (table, column),
    )
    row = cur.fetchone()
    return row["COLUMN_TYPE"] if row else None


def _widen_enums(cur):
    """Adds a missing ENUM column, or MODIFYs one that lacks a new value.

    Comparison is on the *set of allowed values*, not the raw type text: a
    database already allowing every value is left untouched, so a stable
    schema does not cause a table rewrite on every startup. Text comparison
    would also trip over whitespace and column-attribute differences.
    """
    for table, column, definition in WIDENED_ENUMS:
        cur.execute("SHOW TABLES LIKE %s", (table,))
        if cur.fetchone() is None:
            continue

        current = _column_type(cur, table, column)
        if current is None:
            # Created table can still predate the column entirely.
            cur.execute(f"ALTER TABLE `{table}` ADD COLUMN `{column}` {definition}")
            continue

        if set(_enum_values(definition)) <= set(_enum_values(current)):
            continue

        cur.execute(f"ALTER TABLE `{table}` MODIFY `{column}` {definition}")


def _duplicate_urls(cur, table, column):
    """How many URLs appear more than once, which blocks a UNIQUE index."""
    cur.execute(
        f"""
        SELECT COUNT(*) AS groups_found
        FROM (
            SELECT `{column}`
            FROM `{table}`
            GROUP BY `{column}`
            HAVING COUNT(*) > 1
        ) AS duplicates;
        """
    )
    row = cur.fetchone()
    return int(row["groups_found"] or 0)


def _index_exists(cur, table, index):
    cur.execute(
        """
        SELECT 1
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = %s
          AND INDEX_NAME = %s
        LIMIT 1;
        """,
        (table, index),
    )
    return cur.fetchone() is not None


def _add_missing_indexes(cur):
    """Adds the UNIQUE indexes in `REQUIRED_INDEXES`, if the data allows it.

    A report URL identifies a report: without this constraint, losing a
    `fetches` receipt let the crawler commit the same report twice (the
    pipeline only checked the receipt, never `audit_headers`). Making it a
    database rule means the duplicate cannot come back.

    The index is skipped, with a warning, when the table already holds
    duplicates — `ALTER TABLE ... ADD UNIQUE` would abort the whole init
    otherwise. Leaving the data alone and saying so is the safe choice: the
    operator decides which copy to keep.
    """
    for table, index, column, prefix in REQUIRED_INDEXES:
        cur.execute("SHOW TABLES LIKE %s", (table,))
        if cur.fetchone() is None:
            continue
        if _index_exists(cur, table, index):
            continue

        duplicates = _duplicate_urls(cur, table, column)
        if duplicates:
            print(
                f"WARNING: {table}.{column} has {duplicates} duplicated "
                f"value(s); skipping UNIQUE index {index}. Resolve the "
                "duplicates and re-run to add it."
            )
            continue

        # TEXT columns cannot be indexed without a prefix length.
        indexed = f"`{column}`({prefix})" if prefix else f"`{column}`"
        cur.execute(f"ALTER TABLE `{table}` ADD UNIQUE INDEX `{index}` ({indexed})")


def _sql_dir_for(script_dir):
    """Picks the SQL directory for a given script directory.

    Split out from `resolve_sql_dir` so both layouts can be unit-tested without
    touching the real filesystem.
    """
    nested = Path(script_dir) / "sql"
    if nested.is_dir():
        return nested
    return Path(script_dir)


def resolve_sql_dir():
    """Locates the directory holding the seed SQL files.

    The two layouts that must both work:

    * Container image — `data/Containerfile` sets `WORKDIR /app`, copies
      `db_init.py` to `/app/`, and copies `scripts/*.sql` into `/app/sql/`.
      So the files are at `<script dir>/sql`.
    * Repository / local run — `db_init.py` and the `.sql` files sit side by
      side in `data/scripts/`. So the files are at `<script dir>` itself.

    The nested directory wins when it exists, because that is the packaged
    layout. `SQL_DIR` overrides both (for example a mounted volume).

    The previous hardcoded `/sql` matched neither layout: the image has no
    `/sql`, so every run raised FileNotFoundError before executing a single
    file and no seed data (including the tag list) was ever applied.
    """
    override = os.environ.get("SQL_DIR")
    if override:
        return Path(override)

    return _sql_dir_for(Path(__file__).resolve().parent)


if __name__ == "__main__":
    init_db(resolve_sql_dir())
    print("Database initialization complete")
