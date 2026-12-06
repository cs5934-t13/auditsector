import json
import unittest
from unittest.mock import patch

from scrapy import Request
from scrapy.http import TextResponse

from fetcher.spiders.spiders import SanFranciscoCASpider


def response(url, body):
    return TextResponse(
        url=url,
        request=Request(url),
        body=body.encode(),
        encoding="utf-8",
    )


def documents_response(offset, total, urls):
    url = SanFranciscoCASpider.documents_url.format(offset=offset)
    body = {
        "meta": {"total_count": total},
        "items": [{"file": url} for url in urls],
    }
    return response(url, json.dumps(body))


class SanFranciscoSpiderTests(unittest.TestCase):
    def setUp(self):
        self.spider = SanFranciscoCASpider(schedule_id=1)

    def test_paginates_and_downloads_only_new_pdfs(self):
        portal = response("https://www.sf.gov/controller-report-portal", "<main></main>")
        first_request = list(self.spider.parse(portal))[0]
        self.assertEqual(first_request.url, self.spider.documents_url.format(offset=0))

        first_page = documents_response(0, 4, [
            "https://media.api.sf.gov/documents/report.pdf",
            "https://media.api.sf.gov/documents/data.xlsx",
        ])
        next_request = list(self.spider.parse_documents(first_page, **first_request.cb_kwargs))[0]
        self.assertEqual(next_request.url, self.spider.documents_url.format(offset=2))

        second_page = documents_response(2, 4, [
            "https://media.api.sf.gov/documents/REPORT.PDF?download=1",
            "https://media.api.sf.gov/documents/report.pdf",
        ])
        with patch.object(self.spider, "get_processed_urls", return_value={
            "https://media.api.sf.gov/documents/report.pdf",
        }), patch("fetcher.spiders.record_total") as record_total:
            result = list(self.spider.parse_documents(second_page, **next_request.cb_kwargs))
        self.assertEqual(result, [{"file_urls": [
            "https://media.api.sf.gov/documents/REPORT.PDF?download=1",
        ]}])
        record_total.assert_called_once_with(1, 1)

    def test_incomplete_page_fails_instead_of_skipping_reports(self):
        page = documents_response(10, 12, [])
        with self.assertRaisesRegex(ValueError, "incomplete page"):
            list(self.spider.parse_documents(page, offset=10, pdf_urls=[]))

    def test_legacy_source_still_extracts_pdf_links(self):
        page = response(
            "https://www.sf.gov/information--city-services-auditor",
            '<main><a href="/report.pdf">Report</a></main>',
        )
        with patch.object(self.spider, "get_processed_urls", return_value=set()), patch(
            "fetcher.spiders.record_total"
        ):
            result = list(self.spider.parse(page))
        self.assertEqual(result, [{"file_urls": ["https://www.sf.gov/report.pdf"]}])


if __name__ == "__main__":
    unittest.main()
