"""Tests for `PATCH /schedules/<id>`: changing an existing schedule's frequency.

Only an administrator may change a schedule, matching deletion: both change what
the shared worker does on every analyst's behalf.
"""

import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch

import pymysql

from app import app
from blueprints.schedules import _shift_next_run


def _row(frequency="WEEKLY", next_run_at=datetime(2026, 12, 8, 12, 0)):
    """One row shaped like `_SCHEDULE_SELECT`'s output."""
    return {
        "schedule_id": 16,
        "source_link": "https://www.seattle.gov/city-auditor/reports",
        "scan_frequency": frequency,
        "scan_status": "ACTIVE",
        "last_run_at": datetime(2026, 12, 1, 12, 0),
        "last_run_status": "SUCCESS",
        "last_error": None,
        "last_error_code": None,
        "last_error_detail": None,
        "current_run_started_at": None,
        "run_total": None,
        "run_downloaded": 0,
        "run_processed": 0,
        "next_run_at": next_run_at,
        "created_at": datetime(2026, 11, 1, 9, 0),
        "created_by": 1,
        "created_by_username": "ferguszo",
        "report_count": 0,
    }


class TestNextRunShift(unittest.TestCase):
    """The anchor is shifted by the interval delta, never reset to \"now\"."""

    def test_shrinking_the_cadence_moves_the_run_earlier(self):
        # A month out on a monthly cadence becomes a day out on a daily one.
        start = datetime(2026, 12, 8, 12, 0)
        shifted = _shift_next_run(start, "MONTHLY", "DAILY")
        self.assertEqual(shifted, start - __import__("datetime").timedelta(days=30)
                         + __import__("datetime").timedelta(days=1))

    def test_growing_the_cadence_moves_the_run_later(self):
        start = datetime(2026, 12, 8, 12, 0)
        shifted = _shift_next_run(start, "DAILY", "WEEKLY")
        self.assertGreater(shifted, start)

    def test_same_frequency_is_a_no_op(self):
        start = datetime(2026, 12, 8, 12, 0)
        self.assertEqual(_shift_next_run(start, "WEEKLY", "WEEKLY"), start)

    def test_unscheduled_stays_null(self):
        # NULL means "never run"; the worker scans it on the next pass, and
        # inventing a timestamp here would delay that.
        self.assertIsNone(_shift_next_run(None, "WEEKLY", "DAILY"))

    def test_archive_keeps_the_existing_timestamp(self):
        # ARCHIVE has no real interval, so moving the anchor would be a guess.
        start = datetime(2026, 12, 8, 12, 0)
        self.assertEqual(_shift_next_run(start, "ARCHIVE", "DAILY"), start)


class UpdateScheduleEndpointTests(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        with self.client.session_transaction() as session:
            session["username"] = "ferguszo"

    def _connection(self, current, updated=None):
        """Answers: the current-row lookup, the UPDATE, then the re-read."""
        cursor = MagicMock()
        cursor.fetchone.side_effect = [current, updated or _row(frequency="DAILY")]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor
        return conn, cursor

    def _patch_admin(self, is_admin=True):
        """Stubs the live role lookup used by `admin_required`.

        `admin_required` closes over `auth.current_role`, so patching the name in
        `blueprints.schedules` only affects `_is_admin()`; the guard itself reads
        `auth.current_role`. Both must be patched, or the guard hits the real
        database and the test sees a connection error instead of a 403.
        """
        row = {"user_id": 1, "user_role": "ADMIN" if is_admin else "ANALYST",
               "user_status": "ACTIVE"}
        return _patch_both(row)

    def test_updates_the_frequency_and_returns_the_row(self):
        conn, cursor = self._connection(
            {"scan_frequency": "WEEKLY", "next_run_at": datetime(2026, 12, 8, 12, 0)}
        )
        with self._patch_admin(), patch("db.get_db_connection", return_value=conn):
            response = self.client.patch(
                "/schedules/16", json={"scan_frequency": "DAILY"}
            )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()["data"]
        self.assertEqual(len(body), 1)
        self.assertEqual(body[0]["scan_frequency"], "DAILY")

        update = next(
            (call for call in cursor.execute.call_args_list
             if "UPDATE schedules" in str(call)),
            None,
        )
        self.assertIsNotNone(update)
        self.assertIn("DAILY", str(update))

    def test_frequency_is_case_insensitive(self):
        conn, _ = self._connection(
            {"scan_frequency": "WEEKLY", "next_run_at": None}
        )
        with self._patch_admin(), patch("db.get_db_connection", return_value=conn):
            response = self.client.patch(
                "/schedules/16", json={"scan_frequency": "weekly"}
            )
        self.assertEqual(response.status_code, 200)

    def test_missing_field_is_rejected(self):
        with self._patch_admin(), patch("db.get_db_connection") as connect:
            response = self.client.patch("/schedules/16", json={})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "MISSING_FIELD")
        connect.assert_not_called()

    def test_non_string_frequency_is_rejected(self):
        with self._patch_admin(), patch("db.get_db_connection") as connect:
            response = self.client.patch("/schedules/16", json={"scan_frequency": 5})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_FREQUENCY")
        connect.assert_not_called()

    def test_archive_cannot_be_selected(self):
        """ARCHIVE is a worker parking state, not an operator choice."""
        with self._patch_admin(), patch("db.get_db_connection") as connect:
            response = self.client.patch(
                "/schedules/16", json={"scan_frequency": "ARCHIVE"}
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_FREQUENCY")
        connect.assert_not_called()

    def test_unknown_schedule_is_a_404(self):
        conn, _ = self._connection(None)
        with self._patch_admin(), patch("db.get_db_connection", return_value=conn):
            response = self.client.patch(
                "/schedules/999", json={"scan_frequency": "DAILY"}
            )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json()["error"]["code"], "SCHEDULE_NOT_FOUND")

    def test_analyst_is_forbidden(self):
        with self._patch_admin(is_admin=False), patch("db.get_db_connection") as connect:
            response = self.client.patch(
                "/schedules/16", json={"scan_frequency": "DAILY"}
            )
        self.assertEqual(response.status_code, 403)
        connect.assert_not_called()

    def test_anonymous_is_unauthorized(self):
        response = app.test_client().patch(
            "/schedules/16", json={"scan_frequency": "DAILY"}
        )
        self.assertEqual(response.status_code, 401)

    def test_database_failure_is_a_500(self):
        with self._patch_admin(), patch(
            "db.get_db_connection", side_effect=pymysql.MySQLError("boom")
        ):
            response = self.client.patch(
                "/schedules/16", json={"scan_frequency": "DAILY"}
            )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.get_json()["error"]["code"], "INTERNAL_SERVER_ERROR"
        )


def _patch_both(row):
    """Patches `current_role` in both places that read it.

    `blueprints.schedules._is_admin()` reads the imported name, while
    `auth.admin_required` calls the module-level function. A single patch leaves
    the guard talking to the real database.
    """
    from contextlib import ExitStack

    class _Both:
        def __enter__(self):
            self._stack = ExitStack()
            self._stack.enter_context(
                patch("blueprints.schedules.current_role", return_value=row)
            )
            self._stack.enter_context(patch("auth.current_role", return_value=row))
            return self

        def __exit__(self, *exc):
            return self._stack.__exit__(*exc)

    return _Both()


if __name__ == "__main__":
    unittest.main()
