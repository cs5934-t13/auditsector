import unittest
from datetime import date
from unittest.mock import patch, MagicMock

from app import app
from services.audits.audits import (
    TAG_TREND_INTERVALS,
    bucket_label,
    bucket_period,
    next_bucket,
    parse_range,
    ranked_tags,
)


class TestYearBuckets(unittest.TestCase):
    """`YEAR` is a tag-trend-only interval; its arithmetic is pure."""

    def test_year_bucket_snaps_to_january_first(self):
        self.assertEqual(
            next_bucket(date(2026, 1, 1), "YEAR"), date(2027, 1, 1)
        )

    def test_year_period_and_label(self):
        self.assertEqual(bucket_period(date(2026, 1, 1), "YEAR"), "2026")
        self.assertEqual(bucket_label(date(2026, 1, 1), "YEAR"), "2026")

    def test_tag_trend_intervals_exclude_day(self):
        self.assertNotIn("DAY", TAG_TREND_INTERVALS)
        self.assertEqual(TAG_TREND_INTERVALS, {"WEEK", "MONTH", "YEAR"})


class TestTagTrendRange(unittest.TestCase):
    def setUp(self):
        app.config["TESTING"] = True

    def _parse(self, query=""):
        with app.test_request_context(f"/tags/over-time{query}"):
            from flask import request

            return parse_range(request.args, TAG_TREND_INTERVALS)

    def test_year_interval_buckets_cover_the_range(self):
        _, _, interval, buckets = self._parse(
            "?start_date=2024-01-01&end_date=2026-12-31&interval=YEAR"
        )
        self.assertEqual(interval, "YEAR")
        self.assertEqual(
            buckets, [date(2024, 1, 1), date(2025, 1, 1), date(2026, 1, 1)]
        )

    def test_day_interval_is_rejected_here(self):
        with self.assertRaises(ValueError) as raised:
            self._parse("?interval=DAY")
        message = str(raised.exception)
        self.assertIn("WEEK", message)
        self.assertIn("YEAR", message)
        self.assertNotIn("DAY", message)

    def test_default_range_is_twelve_months(self):
        _, _, interval, buckets = self._parse()
        self.assertEqual(interval, "MONTH")
        self.assertEqual(len(buckets), 12)

    def test_reversed_range_is_rejected(self):
        with self.assertRaises(ValueError):
            self._parse("?start_date=2026-05-01&end_date=2026-01-01")


class TestRankedTags(unittest.TestCase):
    def test_orders_by_count_then_name(self):
        totals = {"Zebra": 3, "apple": 3, "Beta": 5}
        self.assertEqual(ranked_tags(totals, None), ["Beta", "apple", "Zebra"])

    def test_limit_keeps_the_most_used(self):
        totals = {"A": 1, "B": 9, "C": 4}
        self.assertEqual(ranked_tags(totals, 2), ["B", "C"])

    def test_limit_does_not_pad_when_tags_run_out(self):
        self.assertEqual(ranked_tags({"A": 1}, 5), ["A"])

    def test_repeated_calls_are_stable(self):
        totals = {"A": 2, "B": 2, "C": 2}
        self.assertEqual(ranked_tags(totals, 2), ranked_tags(totals, 2))


class TestTagTrendEndpoint(unittest.TestCase):
    """Endpoint wiring, including top-N ranking and sparse buckets."""

    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()

    def _sign_in(self):
        with self.client.session_transaction() as session:
            session["username"] = "testuser"

    def _connection(self, tag_rows, report_rows):
        """Answers the endpoint's two queries in order.

        First the per-tag counts (the JOIN), then the per-bucket report totals.
        """
        cursor = MagicMock()
        cursor.fetchall.side_effect = [tag_rows, report_rows]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor
        return conn

    def test_ranks_tags_and_fills_empty_buckets(self):
        self._sign_in()
        tag_rows = [
            {"bucket": date(2026, 2, 1), "tag": "Inventory", "total": 3},
            {"bucket": date(2026, 2, 1), "tag": "Fixed Assets", "total": 1},
            {"bucket": date(2026, 3, 1), "tag": "Inventory", "total": 2},
        ]
        report_rows = [
            {"bucket": date(2026, 2, 1), "total": 4},
            {"bucket": date(2026, 3, 1), "total": 2},
        ]

        with patch(
            "db.get_db_connection",
            return_value=self._connection(tag_rows, report_rows),
        ):
            response = self.client.get(
                "/tags/over-time"
                "?start_date=2026-01-01&end_date=2026-03-31&interval=MONTH"
            )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()

        # Inventory (5) outranks Fixed Assets (1); both fit under the default
        # limit of 8, so both are returned, most-used first.
        self.assertEqual(body["tags"], ["Inventory", "Fixed Assets"])
        self.assertEqual(body["totals"], {"Inventory": 5, "Fixed Assets": 1})
        # Two distinct tags had reports in the range, both were returned.
        self.assertEqual(body["available"], 2)

        self.assertEqual(
            [point["period"] for point in body["data"]],
            ["2026-01", "2026-02", "2026-03"],
        )
        # January has no data at all, so it is zero rather than omitted.
        self.assertEqual(body["data"][0]["total"], 0)
        self.assertEqual(body["data"][0]["counts"], {})
        self.assertEqual(body["data"][1]["total"], 4)
        self.assertEqual(
            body["data"][1]["counts"],
            {"Inventory": 3, "Fixed Assets": 1},
        )
        # March has Inventory only; the other series is absent, not zero.
        self.assertEqual(body["data"][2]["counts"], {"Inventory": 2})

    def test_limit_controls_how_many_series_return(self):
        self._sign_in()
        tag_rows = [
            {"bucket": date(2026, 1, 1), "tag": name, "total": count}
            for name, count in (("A", 5), ("B", 3), ("C", 1))
        ]
        report_rows = [{"bucket": date(2026, 1, 1), "total": 9}]

        with patch(
            "db.get_db_connection",
            return_value=self._connection(tag_rows, report_rows),
        ):
            response = self.client.get(
                "/tags/over-time"
                "?start_date=2026-01-01&end_date=2026-01-31&interval=MONTH&limit=2"
            )

        body = response.get_json()
        self.assertEqual(body["tags"], ["A", "B"])
        self.assertEqual(set(body["data"][0]["counts"]), {"A", "B"})
        # Three tags had reports, but only two were requested.
        self.assertEqual(body["available"], 3)

    def test_bucket_total_counts_distinct_reports_not_tag_hits(self):
        self._sign_in()
        # One report carries two tags: the per-tag counts sum to 2, but the
        # bucket holds 1 report. `total` must report the report count.
        tag_rows = [
            {"bucket": date(2026, 1, 1), "tag": "Inventory", "total": 1},
            {"bucket": date(2026, 1, 1), "tag": "Fixed Assets", "total": 1},
        ]
        report_rows = [{"bucket": date(2026, 1, 1), "total": 1}]

        with patch(
            "db.get_db_connection",
            return_value=self._connection(tag_rows, report_rows),
        ):
            response = self.client.get(
                "/tags/over-time"
                "?start_date=2026-01-01&end_date=2026-01-31&interval=MONTH"
            )

        point = response.get_json()["data"][0]
        self.assertEqual(point["total"], 1)
        self.assertEqual(sum(point["counts"].values()), 2)

    def test_no_tagged_reports_returns_empty_series(self):
        self._sign_in()
        with patch(
            "db.get_db_connection",
            return_value=self._connection([], []),
        ):
            response = self.client.get(
                "/tags/over-time"
                "?start_date=2026-01-01&end_date=2026-02-28&interval=MONTH"
            )

        self.assertEqual(response.status_code, 200)
        body = response.get_json()
        self.assertEqual(body["tags"], [])
        self.assertEqual(body["totals"], {})
        self.assertEqual(body["available"], 0)
        self.assertEqual(len(body["data"]), 2)
        self.assertTrue(all(point["counts"] == {} for point in body["data"]))

    def test_requires_a_session(self):
        response = self.client.get("/tags/over-time")
        self.assertEqual(response.status_code, 401)

    def test_invalid_limit_returns_400(self):
        self._sign_in()
        for limit in ("0", "11", "abc", ""):
            response = self.client.get(f"/tags/over-time?limit={limit}")
            self.assertEqual(response.status_code, 400, limit)
            self.assertEqual(response.get_json()["error"]["code"], "INVALID_LIMIT")

    def test_limit_of_10_is_accepted(self):
        self._sign_in()
        with patch(
            "db.get_db_connection",
            return_value=self._connection([], []),
        ):
            response = self.client.get("/tags/over-time?limit=10")
        self.assertEqual(response.status_code, 200)

    def test_invalid_interval_returns_400(self):
        self._sign_in()
        response = self.client.get("/tags/over-time?interval=DAY")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.get_json()["error"]["code"], "INVALID_DATE_RANGE"
        )

    def test_database_failure_returns_500(self):
        import pymysql

        self._sign_in()
        with patch("db.get_db_connection", side_effect=pymysql.MySQLError("boom")):
            response = self.client.get("/tags/over-time")
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.get_json()["error"]["code"], "INTERNAL_SERVER_ERROR"
        )


if __name__ == "__main__":
    unittest.main()
