"""Tests for the fetch-pipeline dedupe and terminal-failure rules.

These are the rules that decide what a crawl does on its *second* run, so they
are the ones that decide whether a broken source costs money forever.
"""

import unittest
from unittest.mock import MagicMock, patch

from fetcher.spiders import BaseSpider


class NewFilesTests(unittest.TestCase):
    """`new_files` decides what is worth re-fetching."""

    def _spider(self, done):
        spider = BaseSpider.__new__(BaseSpider)
        spider.schedule_id = 1
        spider.discovered_total = 0
        spider.get_processed_urls = MagicMock(return_value=set(done))
        return spider

    def test_a_page_with_no_links_is_still_a_failure(self):
        """No links means the selector broke, which must be visible."""
        spider = self._spider(set())
        with self.assertRaises(ValueError) as raised:
            spider.new_files([])
        self.assertIn("collection page selector", str(raised.exception))

    def test_a_fully_processed_page_is_not_a_failure(self):
        """The whole point: nothing new is a normal outcome, not a broken source.

        Reporting it as an error made a working source look permanently broken
        once its first full crawl had committed everything.
        """
        urls = ["https://example.gov/a.pdf", "https://example.gov/b.pdf"]
        spider = self._spider(urls)

        self.assertEqual(spider.new_files(urls), [])

    def test_only_new_urls_are_returned(self):
        old, new = "https://example.gov/old.pdf", "https://example.gov/new.pdf"
        spider = self._spider([old])

        self.assertEqual(spider.new_files([old, new]), [new])

    def test_failed_urls_are_not_retried(self):
        """A permanently unprocessable PDF costs two AI calls per run forever."""
        bad, good = "https://example.gov/bad.pdf", "https://example.gov/good.pdf"
        spider = self._spider([bad])

        self.assertEqual(spider.new_files([bad, good]), [good])

    def test_a_downloaded_receipt_does_not_suppress(self):
        """DOWNLOADED means "on disk, not committed" — it still needs processing."""
        spider = self._spider(set())
        with patch.object(spider, "get_processed_urls", return_value=set()) as done:
            url = "https://example.gov/a.pdf"
            self.assertEqual(spider.new_files([url]), [url])
        done.assert_called_once()

    def test_duplicate_links_in_one_page_are_collapsed(self):
        url = "https://example.gov/a.pdf"
        spider = self._spider(set())

        with patch("fetcher.spiders.record_total"):
            self.assertEqual(spider.new_files([url, url, url]), [url])


class ProcessedUrlQueryTests(unittest.TestCase):
    def test_only_settled_statuses_suppress_work(self):
        cursor = MagicMock()
        cursor.fetchall.return_value = [{"fetch_url": "https://example.gov/a.pdf"}]
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor

        spider = BaseSpider.__new__(BaseSpider)
        spider.name = "example"

        with patch("fetcher.spiders.connect_db", return_value=conn):
            result = spider.get_processed_urls()

        self.assertEqual(result, {"https://example.gov/a.pdf"})
        sql = cursor.execute.call_args.args[0]
        self.assertIn("PROCESSED", sql)
        self.assertIn("FAILED", sql)
        # DOWNLOADED must NOT be in the suppressing set.
        self.assertNotIn("'DOWNLOADED'", sql)


class RecordFailureTests(unittest.TestCase):
    def test_a_failure_is_recorded_as_a_terminal_receipt(self):
        from fetcher.pipelines import _record_failure  # pylint: disable=import-outside-toplevel

        cursor = MagicMock()
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor
        spider = MagicMock()
        spider.name = "example"

        with patch("fetcher.pipelines.connect_db", return_value=conn):
            _record_failure(spider, "https://example.gov/bad.pdf", ValueError("no text"))

        sql, params = cursor.execute.call_args.args
        self.assertIn("'FAILED'", sql)
        self.assertEqual(params, ("example", "https://example.gov/bad.pdf"))
        # A re-download must not reset it back to DOWNLOADED.
        self.assertIn("ON DUPLICATE KEY UPDATE status='FAILED'", sql)
        # `with conn` in pymysql CLOSES instead of committing, so an explicit
        # commit is required or the receipt is silently discarded and the file
        # is retried forever.
        conn.commit.assert_called_once()

    def test_a_receipt_failure_is_swallowed(self):
        """Losing the receipt just means the file is retried; do not fail a crawl."""
        from fetcher.pipelines import _record_failure  # pylint: disable=import-outside-toplevel

        spider = MagicMock()
        spider.name = "example"

        with patch("fetcher.pipelines.connect_db", side_effect=RuntimeError("db down")):
            _record_failure(spider, "https://example.gov/bad.pdf", ValueError("no text"))


class RecordDownloadsTests(unittest.TestCase):
    def test_recording_downloads_never_downgrades_a_settled_receipt(self):
        from fetcher.pipelines import _record_downloads  # pylint: disable=import-outside-toplevel

        cursor = MagicMock()
        conn = MagicMock()
        conn.__enter__.return_value = conn
        conn.cursor.return_value.__enter__.return_value = cursor
        spider = MagicMock()
        spider.name = "example"

        with patch("fetcher.pipelines.connect_db", return_value=conn):
            _record_downloads(spider, [{"url": "https://example.gov/a.pdf"}])

        sql, _ = cursor.executemany.call_args.args
        # `status=status` keeps whatever is there, so a FAILED row stays FAILED.
        self.assertIn("ON DUPLICATE KEY UPDATE status=status", sql)
        self.assertIn("'DOWNLOADED'", sql)
        # Same commit trap as `_record_failure`: without this the receipts were
        # discarded, so a killed crawl had nothing to resume from.
        conn.commit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
