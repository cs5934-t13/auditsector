# GET /audits/published-over-time API Contract

## Purpose

Returns the number of audit reports **published** per time bucket, ordered
oldest to newest. Powers the homepage "Reports published over time" chart
(`web/client/app/src/components/PublishedOverTimeChart.tsx`) and lives beside
`GET /audits/scan-activity`.

The two endpoints have the same shape and differ only in which timestamp they
bucket:

| Endpoint | Buckets on | Answers |
|---|---|---|
| `/audits/published-over-time` | `audit_headers.audit_date` | When did the reports come out? |
| `/audits/scan-activity` | `audit_headers.created_at` | When did we add them? |

`audit_date` is the publication date derived from the PDF (page-1 masthead, then
creation metadata) — the report's own timeline. A report published in 2019 and
scanned today appears in a 2019 bucket here and in today's bucket on
`/scan-activity`. A visible gap between the two series is therefore expected: it
is the backlog of older reports the scanner picked up, not a bug.

## Request

**Method:** `GET`
**Path:** `/audits/published-over-time`
**Auth:** Session required. An unauthenticated call returns `401`.

### Query Parameters

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `start_date` | date string | No | 12 months ago | First included publication date, `YYYY-MM-DD`. |
| `end_date` | date string | No | End of the current month | Last included publication date, `YYYY-MM-DD`. |
| `interval` | enum | No | `MONTH` | Bucket size: `DAY`, `WEEK`, or `MONTH` (case-insensitive). |

Omitting both dates yields the last 12 months including the current one. Both
boundaries are inclusive. Week buckets start on Monday. A range spanning more
than 1000 buckets returns `400`.

Reports whose `audit_date` falls outside the window are excluded even if they
were scanned recently. A source with an archive deeper than a year will look
sparse under the default range until `start_date` is widened.

### Example Request

```
GET /audits/published-over-time?start_date=2019-01-01&end_date=2026-12-31&interval=YEAR
```

## Successful Response

**Status:** `200 OK`

```json
{
  "data": [
    { "period": "2026-01", "label": "Jan", "total": 7 },
    { "period": "2026-02", "label": "Feb", "total": 12 }
  ]
}
```

| Field | Type | Meaning |
|---|---|---|
| `period` | string | Bucket start, `YYYY-MM-DD` for `DAY`/`WEEK` and `YYYY-MM` for `MONTH`. Stable key, sortable, timezone-free. |
| `label` | string | Short x-axis label (`Jan`, or `Mar 9` for `DAY`/`WEEK`). |
| `total` | integer | Reports published during the bucket. |

Every bucket in the range is returned, including buckets with `total: 0`, so the
client never fills gaps. `data` is never empty for a valid range.

## Error Responses

### Invalid Range or Interval

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "INVALID_DATE_RANGE",
    "message": "interval must be one of DAY, WEEK, MONTH"
  }
}
```

The same code covers an unparseable date, a reversed range, and an oversized
range; the `message` names the offending parameter.

### Authentication Required

**Status:** `401 Unauthorized`

```json
{
  "status": "failed",
  "reason": "authentication required"
}
```

### Internal Server Error

**Status:** `500 Internal Server Error`

```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "Unable to aggregate published reports."
  }
}
```
