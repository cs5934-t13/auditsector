"""Tests for the scheduler polling loop: retry behaviour and orphan recovery."""

import unittest
from unittest.mock import MagicMock, Mock, patch

import pymysql

from services.scheduler.runner import run_forever


def _connection(rowcount=0):
    """A connection whose cursor supports the context manager `reclaim` uses."""
    connection = MagicMock()
    connection.cursor.return_value.__enter__.return_value.rowcount = rowcount
    return connection


class RunnerTests(unittest.TestCase):
    def test_database_error_closes_connection_and_retries(self):
        first_connection = _connection()
        second_connection = _connection()
        fake_scan = Mock()

        with (
            patch(
                "services.scheduler.runner.connect_db",
                side_effect=[first_connection, second_connection],
            ) as connect,
            patch(
                "services.scheduler.runner.run_once",
                # 2013 = lost connection; only database errors are retried.
                side_effect=[pymysql.err.OperationalError(2013, "Lost connection"), None],
            ) as process,
            patch(
                "services.scheduler.runner.time.sleep",
                side_effect=[None, None, KeyboardInterrupt],
            ) as wait,
            self.assertLogs(
                "services.scheduler.runner", level="ERROR"
            ),
        ):
            run_forever(fake_scan, poll_seconds=60)

        self.assertEqual(connect.call_count, 2)
        self.assertEqual(process.call_count, 2)
        first_connection.close.assert_called_once()
        second_connection.close.assert_called_once()
        # Two five-second retry waits, then the normal poll interval.
        self.assertEqual([call.args[0] for call in wait.call_args_list], [5, 5, 60])

    def test_unexpected_error_closes_connection_and_propagates(self):
        connection = _connection()
        fake_scan = Mock()

        with (
            patch(
                "services.scheduler.runner.connect_db",
                side_effect=[connection],
            ) as connect,
            patch(
                "services.scheduler.runner.run_once",
                side_effect=RuntimeError("Unexpected bug"),
            ),
            patch(
                "services.scheduler.runner.time.sleep",
                side_effect=[None],
            ),
        ):
            # A real bug must stop the worker so the pod restarts it, rather than
            # being swallowed and leaving the scheduler silently idle.
            with self.assertRaises(RuntimeError):
                run_forever(fake_scan, poll_seconds=60)

        self.assertEqual(connect.call_count, 1)
        connection.close.assert_called_once()

    def test_orphaned_runs_are_reclaimed_once_per_process(self):
        """A restart must not re-run the sweep on every pass."""
        first = _connection()
        second = _connection()
        fake_scan = Mock()

        with (
            patch(
                "services.scheduler.runner.connect_db",
                side_effect=[first, second],
            ),
            patch("services.scheduler.runner.run_once", return_value=0),
            patch(
                "services.scheduler.runner.reclaim_orphaned_runs",
                return_value=2,
            ) as reclaim,
            patch(
                "services.scheduler.runner.time.sleep",
                side_effect=[None, None, KeyboardInterrupt],
            ),
            self.assertLogs("services.scheduler.runner", level="INFO") as logs,
        ):
            run_forever(fake_scan, poll_seconds=60)

        # Two passes, but the sweep only on the first.
        self.assertEqual(reclaim.call_count, 1)
        self.assertTrue(
            any("in-progress run marker" in line for line in logs.output),
            logs.output,
        )

    def test_reclaim_failure_is_retried_on_the_next_pass(self):
        """A transient database error during the sweep must not kill the worker."""
        broken = _connection()
        healthy = _connection()
        fake_scan = Mock()

        with (
            patch(
                "services.scheduler.runner.connect_db",
                side_effect=[broken, healthy],
            ),
            patch("services.scheduler.runner.run_once", return_value=0),
            patch(
                "services.scheduler.runner.reclaim_orphaned_runs",
                side_effect=[pymysql.err.OperationalError(2013, "Lost connection"), 0],
            ) as reclaim,
            patch(
                "services.scheduler.runner.time.sleep",
                side_effect=[None, None, KeyboardInterrupt],
            ),
            self.assertLogs("services.scheduler.runner", level="ERROR"),
        ):
            run_forever(fake_scan, poll_seconds=60)

        # Attempted twice: the first failure left `reclaimed` unset.
        self.assertEqual(reclaim.call_count, 2)


if __name__ == "__main__":
    unittest.main()
        