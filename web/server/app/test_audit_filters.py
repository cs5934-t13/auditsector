"""Tests for server-side filtering of the audit-report list endpoints.

Filtering happens in SQL because both lists paginate on the server: the Data
Grid holds one page, so a client-side filter would search 20 rows and then
report the unfiltered total underneath it.

These cover three layers:

1. `audit_filters.from_args` — the guard between a query string and SQL. An
   unknown column or operator is a 400, never a silently dropped filter.
2. `audit_filters.where_clause` — the compiled SQL, including `LIKE` escaping
   and the NULL handling that `not` needs.
3. Both endpoints — that the filters reach the count *and* the page, and that a
   bad filter does not 400 a request that has valid content.
"""

import os
import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch

# `app.py` reads the secret at import time, so it must exist first. Only set,
# not meaningful — same convention as the other route-level test modules.
os.environ.setdefault("FLASK_SECRET_KEY", "test-only-secret")

from app import app
from services import audit_filters
from services.audit_filters import Filter, from_args, where_clause


def _triplets(*items):
    """Builds the repeated query-parameter mapping the endpoints read."""
    fields, operators, values = [], [], []
    for field, operator, *rest in items:
        fields.append(field)
        operators.append(operator)
        if rest:
            values.append(rest[0])
    return {
        "filter_field": fields,
        "filter_operator": operators,
        "filter_value": values,
    }


class FromArgsTests(unittest.TestCase):
    """`from_args` is the only place request text becomes a filter."""

    def test_no_filters(self):
        self.assertEqual(from_args({}), [])
        self.assertEqual(from_args({"filter_field": [], "filter_operator": []}), [])

    def test_parses_every_supported_operator(self):
        for field, operators in audit_filters.FILTERABLE.items():
            for operator in operators:
                with self.subTest(field=field, operator=operator):
                    value = {
                        "risk_level": "HIGH",
                        "audit_date": "2026-09-01",
                        "created_at": "2026-09-01",
                    }.get(field, "text")
                    args = (
                        _triplets((field, operator))
                        if operator in audit_filters.VALUELESS
                        else _triplets((field, operator, value))
                    )
                    parsed = from_args(args)
                    self.assertEqual(len(parsed), 1)
                    self.assertEqual((parsed[0].field, parsed[0].operator),
                                     (field, operator))

    def test_preserves_item_order(self):
        """The three lists are parallel, so order is the pairing."""
        parsed = from_args(_triplets(
            ("title", "contains", "a"),
            ("risk_level", "is", "HIGH"),
            ("audit_date", "onOrAfter", "2026-01-01"),
        ))
        self.assertEqual([item.field for item in parsed],
                         ["title", "risk_level", "audit_date"])

    def test_risk_level_is_case_insensitive_and_validated(self):
        parsed = from_args(_triplets(("risk_level", "is", "high")))
        self.assertEqual(parsed[0].value, "HIGH")

        with self.assertRaises(ValueError):
            from_args(_triplets(("risk_level", "is", "SEVERE")))

    def test_dates_accept_a_date_or_a_stored_datetime(self):
        parsed = from_args(_triplets(
            ("audit_date", "is", "2026-09-15"),
            ("created_at", "before", "2026-09-30T14:25:00"),
        ))
        self.assertEqual(parsed[0].value, datetime(2026, 9, 15))
        self.assertEqual(parsed[1].value, datetime(2026, 9, 30, 14, 25))

    def test_rejects_a_malformed_date(self):
        for value in ("not-a-date", "2026-02-30", ""):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    from_args(_triplets(("audit_date", "after", value)))

    def test_rejects_an_unknown_column(self):
        """`tags` is a relation, not a column, so it has no WHERE clause."""
        with self.assertRaises(ValueError) as raised:
            from_args(_triplets(("tags", "contains", "Procurement")))
        self.assertIn("cannot filter on", str(raised.exception))

    def test_rejects_an_operator_the_column_does_not_support(self):
        with self.assertRaises(ValueError):
            from_args(_triplets(("risk_level", "contains", "HIGH")))

    def test_rejects_a_missing_value(self):
        with self.assertRaises(ValueError):
            from_args(_triplets(("title", "contains")))

    def test_rejects_mismatched_triplets(self):
        """Two fields but one operator cannot be paired."""
        with self.assertRaises(ValueError):
            from_args({
                "filter_field": ["title", "risk_level"],
                "filter_operator": ["contains"],
                "filter_value": ["a"],
            })

    def test_rejects_injection_in_every_position(self):
        """Request text never reaches SQL, so it can only ever be a parameter."""
        for field, operator, value in (
            ("title; DROP TABLE audit_headers", "contains", "x"),
            ("title", "contains; DROP TABLE audit_headers", "x"),
            ("a.title", "contains", "x"),
        ):
            with self.subTest(field=field, operator=operator):
                with self.assertRaises(ValueError):
                    from_args(_triplets((field, operator, value)))


class WhereClauseTests(unittest.TestCase):
    """The compiled SQL must be safe and preserve the filter's meaning."""

    def test_no_filters_adds_no_clause(self):
        self.assertEqual(where_clause([]), ("", ()))

    def test_qualifies_columns_when_asked(self):
        sql, _ = where_clause([Filter("title", "contains", "x")], alias="a")
        self.assertIn("a.title", sql)

    def test_unqualified_columns_for_a_direct_select(self):
        sql, _ = where_clause([Filter("title", "contains", "x")], alias="")
        self.assertIn("(title LIKE", sql)

    def test_like_metacharacters_are_escaped(self):
        """A literal `%` must not silently become a wildcard."""
        _, params = where_clause([Filter("title", "contains", "100%_off")])
        self.assertEqual(params, ("%100\\%\\_off%",))

    def test_contains_and_its_negation(self):
        sql, _ = where_clause([Filter("title", "contains", "a")])
        self.assertIn("LIKE %s", sql)
        self.assertNotIn("NOT LIKE", sql)

        sql, _ = where_clause([Filter("title", "doesNotContain", "a")])
        self.assertIn("NOT LIKE %s", sql)

    def test_starts_with_and_ends_with_only_add_one_wildcard(self):
        _, params = where_clause([Filter("title", "startsWith", "a")])
        self.assertEqual(params, ("a%",))
        _, params = where_clause([Filter("title", "endsWith", "a")])
        self.assertEqual(params, ("%a",))

    def test_exact_string_comparisons_use_equality(self):
        sql, params = where_clause([Filter("title", "equals", "A")])
        self.assertIn("title = %s", sql)
        self.assertEqual(params, ("A",))

    def test_risk_needs_no_parameter_per_level(self):
        """Risk sorts by enum, so the level travels as a bound value."""
        for operator, fragment in (("is", "= %s"), ("not", "<> %s")):
            with self.subTest(operator=operator):
                sql, params = where_clause([Filter("risk_level", operator, "HIGH")])
                self.assertIn(fragment, sql)
                self.assertEqual(params, ("HIGH",))

    def test_risk_not_keeps_unrated_reports(self):
        """`not HIGH` must include NULL, which SQL's three-valued logic drops."""
        sql, _ = where_clause([Filter("risk_level", "not", "HIGH")])
        self.assertIn("IS NULL", sql)

    def test_risk_emptiness_checks_null(self):
        sql, params = where_clause([Filter("risk_level", "isEmpty", None)])
        self.assertIn("IS NULL", sql)
        self.assertEqual(params, ())

        sql, _ = where_clause([Filter("risk_level", "isNotEmpty", None)])
        self.assertIn("IS NOT NULL", sql)

    def test_dates_compile_to_comparisons(self):
        moment = datetime(2026, 9, 1)
        for operator, fragment in (
            ("is", "= %s"),
            ("after", "> %s"),
            ("onOrAfter", ">= %s"),
            ("before", "< %s"),
            ("onOrBefore", "<= %s"),
        ):
            with self.subTest(operator=operator):
                sql, params = where_clause([Filter("audit_date", operator, moment)])
                self.assertIn(fragment, sql)
                self.assertEqual(params, (moment,))

    def test_multiple_filters_are_conjoined(self):
        sql, params = where_clause([
            Filter("title", "contains", "a"),
            Filter("risk_level", "is", "HIGH"),
        ])
        self.assertEqual(sql.count(" AND "), 2)
        self.assertEqual(params, ("%a%", "HIGH"))

    def test_every_clause_is_parenthesized(self):
        """Without parens, an `OR` inside one filter could swallow the others."""
        sql, _ = where_clause([Filter("risk_level", "not", "HIGH")])
        self.assertTrue(sql.strip().startswith("AND ("))
        self.assertTrue(sql.rstrip().endswith(")"))


class RecentAuditsFilterEndpointTests(unittest.TestCase):
    """`GET /audits/recent` must filter the count and the page together."""

    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        with self.client.session_transaction() as session:
            session["username"] = "analyst"

    def _call(self, query=""):
        seen = {}

        def fake_recent(page, limit, filters=None):
            seen["page"] = page
            seen["limit"] = limit
            seen["filters"] = filters
            where, params = where_clause(filters, alias="")
            seen["where"] = where
            seen["params"] = params
            return [], 0

        with patch("services.audits.audits.recent", side_effect=fake_recent):
            response = self.client.get(f"/audits/recent{query}")
        return response, seen

    def test_no_filter_passes_an_empty_list(self):
        response, seen = self._call()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen["filters"], [])

    def test_passes_filters_through(self):
        response, seen = self._call(
            "?filter_field=risk_level&filter_operator=is&filter_value=HIGH"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen["filters"], [Filter("risk_level", "is", "HIGH")])
        self.assertIn("risk_level = %s", seen["where"])
        self.assertEqual(seen["params"], ("HIGH",))

    def test_a_bad_filter_is_a_400(self):
        response, seen = self._call("?filter_field=tags&filter_operator=contains"
                                    "&filter_value=x")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_FILTER")
        self.assertNotIn("filters", seen)

    def test_a_bad_filter_does_not_hit_the_database(self):
        with patch("db.get_db_connection", side_effect=AssertionError("queried")):
            response = self.client.get(
                "/audits/recent?filter_field=risk_level&filter_operator=is"
                "&filter_value=SEVERE"
            )
        self.assertEqual(response.status_code, 400)


class TagAuditsFilterEndpointTests(unittest.TestCase):
    """The tag page's filters must narrow the tag, never widen it."""

    def setUp(self):
        app.config["TESTING"] = True
        self.client = app.test_client()
        with self.client.session_transaction() as session:
            session["username"] = "analyst"

    def _call(self, query=""):
        seen = {}
        resolved = {"tag_id": 3, "name": "Inventory", "description": None,
                    "boundary": None}

        def fake_audit_page(segment, limit, offset, sort=None, order=None,
                            filters=None):
            seen["filters"] = filters
            seen["where"] = where_clause(filters, alias="a")[0]
            return resolved, [], 0, {}, {"sort": "audit_date", "order": "desc"}

        with patch("services.tags.tags.audit_page", side_effect=fake_audit_page):
            response = self.client.get(f"/tags/inventory/audits{query}")
        return response, seen

    def test_passes_filters_through(self):
        response, seen = self._call(
            "?filter_field=title&filter_operator=contains&filter_value=procurement"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen["filters"], [Filter("title", "contains", "procurement")])
        # Qualified with the joined table's alias, not the pivot's.
        self.assertIn("a.title", seen["where"])

    def test_a_bad_filter_is_a_400(self):
        response, _ = self._call("?filter_field=title&filter_operator=is"
                                 "&filter_value=x")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"]["code"], "INVALID_FILTER")

    def test_an_unknown_tag_is_still_a_404(self):
        """A valid filter must not change how a missing tag is reported."""
        def fake_audit_page(segment, limit, offset, sort=None, order=None,
                            filters=None):
            return None, None, None, None, None

        with patch("services.tags.tags.audit_page", side_effect=fake_audit_page):
            response = self.client.get(
                "/tags/does-not-exist/audits?filter_field=title"
                "&filter_operator=contains&filter_value=x"
            )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json()["error"]["code"], "TAG_NOT_FOUND")


class FilteredQueryTests(unittest.TestCase):
    """The filters must reach the count as well as the page row query."""

    @staticmethod
    def _cursor(count_from, rows, schema=None):
        """Cursor answering the probe, count and page in call order."""
        cursor = MagicMock()
        cursor.fetchall.side_effect = [
            schema or [{"COLUMN_NAME": "tag_id"}, {"COLUMN_NAME": "name"},
                       {"COLUMN_NAME": "description"},
                       {"COLUMN_NAME": "boundary"}],
            [{"tag_id": 1, "name": "Inventory", "description": None,
              "boundary": None}],
            rows,
            [],
        ]
        cursor.fetchone.side_effect = [{"boundary": None}, {"total_items": count_from}]
        return cursor

    def test_tag_count_and_page_share_the_filter(self):
        from services.tags import tags as tag_service

        cursor = self._cursor(0, [])
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        with patch("db.get_db_connection", return_value=conn):
            tag_service.audit_page(
                "inventory", 20, 0,
                filters=[Filter("risk_level", "is", "HIGH")],
            )

        statements = [call.args[0] for call in cursor.execute.call_args_list]
        filtered = [sql for sql in statements if "risk_level = %s" in sql]
        # One for COUNT(*), one for the page (absent here because the count is 0).
        self.assertEqual(len(filtered), 1)
        self.assertIn("COUNT(*)", filtered[0])
        self.assertIn("JOIN audit_headers", filtered[0])

    def test_tag_page_query_is_filtered_too(self):
        from services.tags import tags as tag_service

        cursor = self._cursor(1, [{"audit_id": "a", "title": "T",
                                   "audit_date": datetime(2026, 9, 1),
                                   "created_at": datetime(2026, 9, 2),
                                   "risk_level": "HIGH"}])
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        with patch("db.get_db_connection", return_value=conn):
            tag_service.audit_page(
                "inventory", 20, 0,
                filters=[Filter("risk_level", "is", "HIGH")],
            )

        statements = [call.args[0] for call in cursor.execute.call_args_list]
        filtered = [sql for sql in statements if "risk_level = %s" in sql]
        self.assertEqual(len(filtered), 2)
        self.assertTrue(any("LIMIT" in sql for sql in filtered))

    def test_recent_count_and_page_share_the_filter(self):
        from services.audits import audits as audit_service

        cursor = MagicMock()
        cursor.fetchone.side_effect = [{"total_items": 1}]
        cursor.fetchall.side_effect = [
            [{"audit_id": "a", "title": "T", "audit_date": datetime(2026, 9, 1),
              "created_at": datetime(2026, 9, 2), "risk_level": "HIGH"}],
            [],
        ]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        with patch("db.get_db_connection", return_value=conn):
            rows, total = audit_service.recent(
                1, 20, filters=[Filter("title", "contains", "procurement")]
            )

        self.assertEqual(total, 1)
        self.assertEqual(len(rows), 1)
        statements = [call.args[0] for call in cursor.execute.call_args_list]
        filtered = [sql for sql in statements if "LIKE %s" in sql]
        self.assertEqual(len(filtered), 2)
        self.assertTrue(any("COUNT(*)" in sql for sql in filtered))
        self.assertTrue(any("LIMIT" in sql for sql in filtered))


if __name__ == "__main__":
    unittest.main()


class SourceUrlInListResponsesTests(unittest.TestCase):
    """Both list endpoints must carry the source link each row renders.

    The Source column is an anchor, so the URL has to travel with every row.
    A single omitted key would leave the column permanently blank while the
    detail endpoint still showed the link.
    """

    def test_serialize_row_includes_the_source_url(self):
        from services.audits import audits as audit_service

        row = {
            "audit_id": "a-1",
            "title": "Report",
            "audit_date": datetime(2026, 9, 15),
            "created_at": datetime(2026, 9, 30, 14, 25),
            "risk_level": "MEDIUM",
            "audit_url": "https://example.gov/report.pdf",
        }
        serialized = audit_service.serialize_row(row, ["Human Resources"])
        self.assertEqual(serialized["audit_url"], "https://example.gov/report.pdf")

    def test_serialize_row_normalizes_a_missing_url(self):
        """A row from a database without the column must not raise."""
        from services.audits import audits as audit_service

        row = {
            "audit_id": "a-1",
            "title": "Report",
            "audit_date": datetime(2026, 9, 15),
            "created_at": datetime(2026, 9, 30, 14, 25),
            "risk_level": None,
        }
        self.assertEqual(audit_service.serialize_row(row, [])["audit_url"], "")

    def test_recent_selects_and_serializes_the_url(self):
        from services.audits import audits as audit_service

        cursor = MagicMock()
        cursor.fetchone.side_effect = [{"total_items": 1}]
        cursor.fetchall.side_effect = [
            [{"audit_id": "a-1", "title": "T", "audit_date": datetime(2026, 9, 1),
              "created_at": datetime(2026, 9, 2), "risk_level": "HIGH",
              "audit_url": "https://example.gov/r.pdf"}],
            [],
        ]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        with patch("db.get_db_connection", return_value=conn):
            rows, _ = audit_service.recent(1, 20)

        page_sql = [call.args[0] for call in cursor.execute.call_args_list
                    if "LIMIT" in call.args[0]]
        self.assertEqual(len(page_sql), 1)
        self.assertIn("audit_url", page_sql[0])
        self.assertEqual(rows[0]["audit_url"], "https://example.gov/r.pdf")

    def test_tag_page_selects_and_serializes_the_url(self):
        from services.tags import tags as tag_service

        cursor = MagicMock()
        cursor.fetchall.side_effect = [
            [{"COLUMN_NAME": "tag_id"}, {"COLUMN_NAME": "name"},
             {"COLUMN_NAME": "description"}, {"COLUMN_NAME": "boundary"}],
            [{"tag_id": 1, "name": "Inventory", "description": None,
              "boundary": None}],
            [{"audit_id": "a-1", "title": "T", "audit_date": datetime(2026, 9, 1),
              "created_at": datetime(2026, 9, 2), "risk_level": "HIGH",
              "audit_url": "https://example.gov/r.pdf"}],
            [],
        ]
        cursor.fetchone.side_effect = [{"boundary": None}, {"total_items": 1}]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        with patch("db.get_db_connection", return_value=conn):
            _, rows, _, _, _ = tag_service.audit_page("inventory", 20, 0)

        page_sql = [call.args[0] for call in cursor.execute.call_args_list
                    if "LIMIT" in call.args[0]]
        self.assertEqual(len(page_sql), 1)
        self.assertIn("a.audit_url", page_sql[0])
        self.assertEqual(rows[0]["audit_url"], "https://example.gov/r.pdf")


if __name__ == "__main__":
    unittest.main()


class SourceUrlFilterTests(unittest.TestCase):
    """`audit_url` filters as literal text, which is how a host search works.

    The column shows only the host, so a user searching for a city types
    `seattle.gov`; matching that against the stored URL is what makes the
    control meaningful.
    """

    def test_contains_matches_a_host_substring(self):
        filters = from_args(_triplets(("audit_url", "contains", "seattle.gov")))
        sql, params = where_clause(filters, alias="a")
        self.assertIn("a.audit_url LIKE %s", sql)
        self.assertEqual(params, ("%seattle.gov%",))

    def test_starts_with_sees_the_scheme(self):
        """Documented behaviour: `startsWith` includes whatever the user typed."""
        filters = from_args(_triplets(("audit_url", "startsWith", "https://")))
        _, params = where_clause(filters)
        self.assertEqual(params, ("https://%",))

    def test_like_metacharacters_in_a_url_are_escaped(self):
        filters = from_args(_triplets(("audit_url", "contains", "a_b%c")))
        _, params = where_clause(filters)
        self.assertEqual(params, ("%a\\_b\\%c%",))

    def test_empty_urls_are_distinguishable(self):
        """A report with no source must be findable, not just rendered blank."""
        sql, params = where_clause(from_args(_triplets(("audit_url", "isEmpty"))))
        self.assertIn("a.audit_url = ''", sql)
        self.assertEqual(params, ())

        sql, _ = where_clause(from_args(_triplets(("audit_url", "isNotEmpty"))))
        self.assertIn("a.audit_url <> ''", sql)

    def test_rejects_an_operator_it_does_not_support(self):
        with self.assertRaises(ValueError):
            from_args(_triplets(("audit_url", "after", "2026-01-01")))
