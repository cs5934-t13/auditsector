CREATE TABLE IF NOT EXISTS scan_runs (
    run_id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    schedule_id      BIGINT UNSIGNED NOT NULL,
    started_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at      DATETIME NULL, -- NULL while a run is in progress
    status           ENUM('SUCCESS', 'ERROR', 'UNSUPPORTED') NULL,
    reports_found    INT UNSIGNED NOT NULL DEFAULT 0,
    reports_inserted INT UNSIGNED NOT NULL DEFAULT 0,
    reports_failed   INT UNSIGNED NOT NULL DEFAULT 0,
    error_message    TEXT NULL,
    CONSTRAINT fk_scan_runs_schedule
        FOREIGN KEY (schedule_id) REFERENCES schedules(schedule_id)
        ON DELETE CASCADE,
    INDEX idx_scan_runs_schedule_started (schedule_id, started_at),
    INDEX idx_scan_runs_started (started_at)
);