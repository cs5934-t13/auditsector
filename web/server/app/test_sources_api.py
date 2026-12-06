"""Tests for rejecting unsupported sources at creation.

`POST /sources` refuses a URL no spider can collect. That is what lets the UI stop
evaluating the allow-list: a stored schedule is scannable by construction.
"""

import unittest
from unittest.mock import MagicMock, patch

import pymysql

from app import app


def _connection():
    """A connection whose `users` lookup succeeds and whose insert is recorded."""
    cursor = MagicMock()
    cursor.fetchone.return_value = {"user_id": 1}
    cursor.lastrowid = 42
    conn = MagicMock()
    conn.__enter__.return_value = conn
    conn.cursor.return_value.__enter__.return_value = cursor
    return conn, cursor


class AddSourceTests(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        with self.client.session_transaction() as session:
            session["username"] = "analyst"

    def test_rejects_an_unsupported_source(self):
        conn, cursor = _connection()

        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post(
                "/sources",
                query_string={"source": "https://example.gov/audits"},
            )

        self.assertEqual(response.status_code, 400)
        body = response.get_json()["error"]
        self.assertEqual(body["code"], "UNSUPPORTED_SOURCE")
        # The message must tell the caller what *is* accepted.
        self.assertIn("seattle.gov", body["message"])
        self.assertIn("Supported sources", body["message"])
        # Nothing is written for a rejected source.
        self.assertFalse(
            any("INSERT INTO schedules" in str(call) for call in cursor.execute.call_args_list)
        )

    def test_rejects_a_malformed_url_before_checking_support(self):
        conn, _ = _connection()

        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post(
                "/sources",
                query_string={"source": "not a url"},
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_SOURCE")

    def test_accepts_a_supported_source(self):
        conn, _ = _connection()

        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post(
                "/sources",
                query_string={
                    "source": "https://www.seattle.gov/city-auditor/reports",
                    "frequency": "WEEKLY",
                },
            )

        self.assertEqual(response.status_code, 201)
        item = response.get_json()["data"][0]
        self.assertEqual(item["schedule_id"], 42)
        # Reports which scanner will collect it, so the client need not re-derive.
        self.assertEqual(item["spider"], "seattle_wa")

    def test_accepts_san_francisco_report_portal(self):
        conn, _ = _connection()
        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post(
                "/sources",
                query_string={"source": "https://www.sf.gov/controller-report-portal"},
            )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["data"][0]["spider"], "san_francisco_ca")

    def test_accepts_every_registered_source(self):
        """A regression here means a spider the worker supports is unusable."""
        from supported_sources import SUPPORTED_SOURCES, example_url

        for source in SUPPORTED_SOURCES:
            with self.subTest(spider=source["spider"]):
                conn, _ = _connection()
                with patch("db.get_db_connection", return_value=conn):
                    response = self.client.post(
                        "/sources",
                        query_string={"source": example_url(source)},
                    )
                self.assertEqual(response.status_code, 201)
                self.assertEqual(
                    response.get_json()["data"][0]["spider"], source["spider"]
                )

    def test_rejects_an_unsupported_frequency(self):
        conn, _ = _connection()

        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post(
                "/sources",
                query_string={
                    "source": "https://www.seattle.gov/city-auditor/reports",
                    "frequency": "SOMETIMES",
                },
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_FREQUENCY")


    def test_explicit_collection_is_normalized_and_bound_with_session_owner(self):
        source = "https://www.seattle.gov/city-auditor/reports?year=2026&query='audit'"
        for frequency in (None, "HOURLY", "daily", "WEEKLY", "monthly"):
            with self.subTest(frequency=frequency):
                conn, cursor = _connection()
                args = {"source": source, "type": "cOlLeCtIoN"}
                if frequency is not None:
                    args["frequency"] = frequency
                with patch("db.get_db_connection", return_value=conn):
                    response = self.client.post("/sources", query_string=args)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.json["data"][0], {
                    "schedule_id": 42, "created_by": 1, "source_link": source,
                    "scan_frequency": (frequency or "WEEKLY").upper(),
                    "spider": "seattle_wa", "source_type": "COLLECTION",
                })
                sql, params = cursor.execute.call_args.args
                self.assertIn("source_type", sql)
                self.assertNotIn(source, sql)
                self.assertEqual(params, (1, source, (frequency or "WEEKLY").upper(), "COLLECTION"))
                conn.commit.assert_called_once()

    def test_untyped_request_keeps_existing_response_and_insert_columns(self):
        conn, cursor = _connection()
        source = "https://www.seattle.gov/city-auditor/reports"
        with patch("db.get_db_connection", return_value=conn):
            response = self.client.post("/sources", query_string={"source": source})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["data"][0], {
            "schedule_id": 42, "created_by": 1, "source_link": source,
            "scan_frequency": "WEEKLY", "spider": "seattle_wa",
        })
        sql, params = cursor.execute.call_args.args
        self.assertNotIn("source_type", sql)
        self.assertEqual(params, (1, source, "WEEKLY"))

    def test_invalid_type_never_connects_or_inserts(self):
        for value in ("", "PDF", " collection ", "COLLECTION'); DROP TABLE schedules; --"):
            with self.subTest(value=value), patch("db.get_db_connection") as connect:
                response = self.client.post("/sources", query_string={
                    "source": "https://www.seattle.gov/city-auditor/reports", "type": value,
                })
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json["error"]["code"], "INVALID_SOURCE_TYPE")
                connect.assert_not_called()

    def test_single_report_is_explicitly_unsupported_without_writing(self):
        for source in ("https://example.gov/report.pdf", "https://www.seattle.gov/city-auditor/reports"):
            with self.subTest(source=source), patch("db.get_db_connection") as connect:
                response = self.client.post("/sources", query_string={"source": source, "type": "single"})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json["error"], {
                    "code": "UNSUPPORTED_SOURCE_TYPE",
                    "message": "Single-report sources cannot be scanned yet. Use a supported collection URL.",
                })
                connect.assert_not_called()

    def test_collection_flag_does_not_bypass_supported_source_validation(self):
        with patch("db.get_db_connection") as connect:
            response = self.client.post("/sources", query_string={
                "source": "https://example.gov/audits", "type": "COLLECTION",
            })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json["error"]["code"], "UNSUPPORTED_SOURCE")
        connect.assert_not_called()

    def test_collection_flag_does_not_bypass_frequency_validation(self):
        with patch("db.get_db_connection") as connect:
            response = self.client.post("/sources", query_string={
                "source": "https://www.seattle.gov/city-auditor/reports",
                "type": "collection", "frequency": "ARCHIVE",
            })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json["error"]["code"], "INVALID_FREQUENCY")
        connect.assert_not_called()

    def test_typed_requests_preserve_authentication_and_owner_guards(self):
        args = {"source": "https://www.seattle.gov/city-auditor/reports", "type": "COLLECTION"}
        with patch("db.get_db_connection") as connect:
            response = app.test_client().post("/sources", query_string=args)
            self.assertEqual(response.status_code, 401)
            response = self.client.post("/sources", query_string={**args, "user": "someone-else"})
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json["error"]["code"], "USER_MISMATCH")
            connect.assert_not_called()

    def test_typed_insert_failure_remains_a_generic_database_error(self):
        conn, cursor = _connection()
        cursor.execute.side_effect = [None, pymysql.OperationalError(1054, "private database detail")]
        with patch("db.get_db_connection", return_value=conn), self.assertLogs(app.logger, level="ERROR") as logs:
            response = self.client.post("/sources", query_string={
                "source": "https://www.seattle.gov/city-auditor/reports", "type": "COLLECTION",
            })
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json["error"]["code"], "INTERNAL_SERVER_ERROR")
        self.assertNotIn("private database detail", response.get_data(as_text=True))
        self.assertIn("inserting the schedule", logs.output[0])
        self.assertIn("private database detail", logs.output[0])
        conn.commit.assert_not_called()

    def test_connection_failure_is_logged(self):
        error = pymysql.OperationalError(2003, "connection failed")
        with patch("db.get_db_connection", side_effect=error), self.assertLogs(app.logger, level="ERROR") as logs:
            response = self.client.post("/sources", query_string={
                "source": "https://www.seattle.gov/city-auditor/reports",
            })
        self.assertEqual(response.status_code, 500)
        self.assertIn("connecting to the database", logs.output[0])
        self.assertIn("connection failed", logs.output[0])

    def test_commit_failure_is_logged(self):
        conn, _ = _connection()
        conn.commit.side_effect = pymysql.OperationalError(2013, "commit failed")
        with patch("db.get_db_connection", return_value=conn), self.assertLogs(app.logger, level="ERROR") as logs:
            response = self.client.post("/sources", query_string={
                "source": "https://www.seattle.gov/city-auditor/reports",
            })
        self.assertEqual(response.status_code, 500)
        self.assertIn("committing the schedule", logs.output[0])
        self.assertIn("commit failed", logs.output[0])


if __name__ == "__main__":
    unittest.main()
