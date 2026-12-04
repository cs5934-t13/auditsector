"""Common source identity, committed-download lookup, and progress for spiders."""

import scrapy
from fetcher.progress import record_total
from fetcher.storage import connect_db


class BaseSpider(scrapy.Spider):
    def __init__(self, *args, source_url=None, schedule_id=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.schedule_id = int(schedule_id or 0)
        if self.schedule_id < 1:
            raise ValueError("A real schedule_id is required")
        if source_url:
            self.start_urls = [source_url]
        # Reports this source listed, once the index has been parsed.
        self.discovered_total = 0

    def get_processed_urls(self):
        """URLs that must not be fetched or processed again.

        Two statuses suppress work:

        * ``PROCESSED`` — the report is committed.
        * ``FAILED`` — the file downloaded but can never be processed (for
          example a scanned PDF with no extractable text). Retrying those costs
          a download plus two AI calls per file on *every* run, forever, so a
          permanent failure is recorded once and skipped afterwards.

        A ``DOWNLOADED`` receipt is deliberately *not* suppression: the file is
        on disk but its report is not committed, so it still needs processing
        (and re-fetching it is cheap because `FilesPipeline` keeps the file in
        `FILES_STORE`).
        """
        with connect_db() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT fetch_url FROM fetches "
                "WHERE spider_id=%s AND status IN ('PROCESSED', 'FAILED')",
                (self.name,),
            )
            return {row["fetch_url"] for row in cur.fetchall()}

    def new_files(self, urls):
        """The subset of `urls` that still needs downloading and processing.

        Raises only when the collection page yielded *no* links at all: that
        means the selector is broken, and the source cannot be described as
        "up to date". A page whose links are all already handled returns an
        empty list, which is a normal no-op — reporting it as a failure made a
        working source look permanently broken after its first full crawl.
        """
        urls = list(dict.fromkeys(urls))
        if not urls:
            raise ValueError(
                "No report links found; check the collection page selector"
            )
        done = self.get_processed_urls()
        pending = [url for url in urls if url not in done]

        # Report progress once the index is understood, so the UI can show a
        # denominator instead of an indefinite spinner. Zero is left alone:
        # `record_total` is how the bar learns there is nothing to draw, and
        # the scheduler still writes a success for the run.
        if pending:
            self.discovered_total = len(pending)
            record_total(self.schedule_id, len(pending))
        return pending
