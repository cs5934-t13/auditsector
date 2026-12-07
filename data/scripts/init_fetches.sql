CREATE TABLE IF NOT EXISTS fetches (
    fetch_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    spider_id VARCHAR(255) NOT NULL,
    fetch_url VARCHAR(255) NOT NULL,
    fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- DOWNLOADED means the file is on disk but not yet in `audit_headers`;
    -- PROCESSED means the report was committed; FAILED means the file is
    -- permanently unprocessable (e.g. no extractable text), so it is skipped
    -- on later runs instead of being re-downloaded and re-run through the AI
    -- pipeline forever. Only PROCESSED and FAILED suppress future work, so a
    -- crawl killed mid-processing still resumes.
    status ENUM('DOWNLOADED', 'PROCESSED', 'FAILED') NOT NULL DEFAULT 'PROCESSED',
    UNIQUE KEY uq_fetch_source (spider_id, fetch_url)
);
