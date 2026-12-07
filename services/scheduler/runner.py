"""Single-worker polling loop; MySQL coordinates overlapping worker instances."""

import logging
import time
from datetime import UTC, datetime

import pymysql

from services.scheduler.repository import (
    begin_run,
    connect_db,
    load_schedules,
    reclaim_orphaned_runs,
    save_run,
)
from services.scheduler.scheduler import trigger_due_scans

logger = logging.getLogger(__name__)
LOCK_NAME = "auditsector.scheduler"


def run_once(connection, now, trigger_scan, is_unsupported=None):
    with connection.cursor() as cur:
        cur.execute("SELECT GET_LOCK(%s, 0) AS acquired", (LOCK_NAME,))
        if cur.fetchone()["acquired"] != 1:
            logger.info("Another worker holds the scheduler lock; skipping this pass.")
            return 0
    try:
        schedules = load_schedules(connection)
        connection.commit()  # End the read snapshot before a potentially long crawl.
        logger.info(
            "Pass starting: %s schedule(s) to consider at %s.",
            len(schedules),
            now.isoformat(timespec="seconds"),
        )
        failures = trigger_due_scans(
            schedules,
            now,
            trigger_scan,
            save_result=lambda sid, started, status, next_run, failure=None: (
                save_run(connection, sid, started, status, next_run, failure=failure)
            ),
            clock=lambda: datetime.now(UTC),
            is_unsupported=is_unsupported,
            begin_run=lambda sid, started: begin_run(connection, sid, started),
        )
        logger.info("Pass finished: %s failure(s).", failures)
        return failures
    finally:
        with connection.cursor() as cur:
            cur.execute("SELECT RELEASE_LOCK(%s)", (LOCK_NAME,))


def run_forever(trigger_scan, poll_seconds=60, is_unsupported=None):
    if poll_seconds <= 0:
        raise ValueError("poll_seconds must be greater than zero")

    # The container's start time, captured before any work. `reclaim_orphaned_runs`
    # compares in-progress markers against it to find runs this process cannot be
    # performing.
    process_started_at = datetime.now(UTC)
    reclaimed = None

    try:
        while True:
            run_completed = False

            while not run_completed:
                time.sleep(5)

                try:
                    connection = connect_db()
                    try:
                        if reclaimed is None:
                            # Once per process: a failure to reclaim is retried on
                            # the next pass rather than aborting the worker.
                            reclaimed = reclaim_orphaned_runs(
                                connection, process_started_at
                            )
                            if reclaimed:
                                logger.warning(
                                    "Cleared %s in-progress run marker(s) left by a "
                                    "worker that stopped mid-scan; those schedules "
                                    "are due again now.",
                                    reclaimed,
                                )
                            else:
                                logger.info("No orphaned run markers found.")
                        run_once(
                            connection,
                            datetime.now(UTC),
                            trigger_scan,
                            is_unsupported=is_unsupported,
                        )
                        run_completed = True
                    finally:
                        connection.close()
                except pymysql.err.OperationalError as oe:
                    error_code = oe.args[0] if oe.args else None
                    if error_code != 2003:
                        logger.exception("Scheduler pass failed")
                    logger.info("Retrying database connection in 5 seconds.")

            time.sleep(poll_seconds)
    except KeyboardInterrupt:
        logger.info("Scheduler stopped")
