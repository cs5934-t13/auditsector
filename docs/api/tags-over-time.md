# GET /tags/over-time API Contract

## Status

Implemented. Powers the homepage "Tag trends" chart
(`web/client/app/src/components/TagTrendChart.tsx`) via
`web/client/app/src/api/tagTrends.ts`. Tests: `web/server/app/test_tag_trends.py`
and `web/client/app/tests/tag-trends-api.test.mjs`.

## Purpose

Returns the number of audit reports carrying each tag, per period, for a date
range: "how many reports were tagged *X* in each month?" One series per tag, so
the client can chart the trends as multiple lines.

The series are ranked by total reports in the range, so the chart shows the tags
that actually appear rather than every tag in an open taxonomy. Tags outside the
top `limit` are omitted rather than rolled into an "Other" series, because the
point of the chart is each tag's own trajectory.

This complements `GET /audits/risk-over-time` (severity per period) and
`GET /tags` (all-time counts, no time dimension).

## Request

**Method:** `GET`
**Path:** `/tags/over-time`
**Auth:** Session required. An unauthenticated call returns `401`.

### Query Parameters

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `start_date` | date string | No | 12 months ago | First included report publication date, `YYYY-MM-DD`. |
| `end_date` | date string | No | End of the current month | Last included report publication date, `YYYY-MM-DD`. |
| `interval` | enum | No | `MONTH` | Bucket size: `WEEK`, `MONTH`, or `YEAR` (case-insensitive). |
| `limit` | integer | No | `8` | Number of tag series to return, 1–10. |

Omitting both dates returns the last 12 months including the current one. Both
boundaries are inclusive, and week buckets start on Monday. A range spanning
more than 1000 buckets is rejected rather than returned.

`limit` is capped at **10** because the client's categorical palette has exactly
10 distinguishable colors; above that the legend would repeat a color and two
different tags would draw identically.

`interval=DAY` is **not** accepted here, unlike the other activity endpoints: a
tag trend is read at coarser granularity, and daily buckets over a year would
blow past the bucket cap without being readable. Asking for it returns `400`.

The range filters report publication dates (`audit_headers.audit_date`), not
scan dates, so the series lines up with the reports' own timelines.

### Example Request

```
GET /tags/over-time?start_date=2026-01-01&end_date=2026-07-31&interval=MONTH&limit=5
```

## Counting and Ranking

A report contributes once to each tag it carries, so a report with two tags
counts under both. The `audit_tags` primary key `(audit_id, tag_id)` makes a
duplicate row for the same pair impossible, so no `DISTINCT` is needed.

Series are ranked by **total reports across the whole range**, descending, with
tag name (case-insensitive) as the tiebreak so repeated calls return the same
order and therefore the same legend colors. The `limit` is applied after
ranking.

Each bucket's `total` is the number of **distinct reports** published in that
bucket, including untagged ones. It is therefore *not* the sum of `counts` when
reports carry multiple tags; it equals the figure `GET /audits/scan-activity`
does not report for the same period (that endpoint buckets on `created_at`).

## Successful Response

**Status:** `200 OK`

```json
{
  "data": [
    {
      "period": "2026-01",
      "label": "Jan",
      "total": 42,
      "counts": { "Inventory": 12, "Fixed Assets": 7 }
    },
    {
      "period": "2026-02",
      "label": "Feb",
      "total": 58,
      "counts": { "Inventory": 15 }
    }
  ],
  "tags": ["Inventory", "Fixed Assets"],
  "totals": { "Inventory": 27, "Fixed Assets": 7 },
  "available": 14
}
```

| Field | Type | Meaning |
|---|---|---|
| `data` | array | One entry per bucket, oldest first. |
| `data[].period` | string | Bucket start, stable and sortable: `YYYY-MM-DD` for `WEEK`, `YYYY-MM` for `MONTH`, `YYYY` for `YEAR`. |
| `data[].label` | string | Short x-axis label (`Jan`, `Mar 9`, or `2026`). |
| `data[].total` | integer | Distinct reports published in the bucket, tagged or not. |
| `data[].counts` | object | Tag name → report count. **Sparse**: a tag with no reports in the bucket is omitted, not set to zero. |
| `tags` | array of strings | The ranked series, most-used first. This is the order to colour and label lines in. |
| `totals` | object | Each returned tag's whole-range report count (the ranking key). |
| `available` | integer | Tags with any reports in the range, **before** `limit` truncated the list. Equal to `tags.length` when nothing was cut. |

`counts` is sparse so the payload stays small when there are many buckets and
tags; the client already fills gaps with zero, since a missing key means "none
in this period".

An empty bucket keeps `counts: {}`. `data` always contains one entry per bucket
in the range, so `data: []` is never returned for a valid range.

## Empty Response

A range with no tagged reports returns `200 OK` with every bucket zeroed and no
series:

```json
{
  "data": [
    { "period": "2026-01", "label": "Jan", "total": 0, "counts": {} }
  ],
  "tags": [],
  "totals": {},
  "available": 0
}
```

## Error Responses

### Invalid Range or Interval

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "INVALID_DATE_RANGE",
    "message": "interval must be one of WEEK, MONTH, YEAR"
  }
}
```

The same code covers an unparseable date, an unsupported interval (including
`DAY`), and an oversized range; the `message` names the offending parameter.

### Invalid Limit

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "INVALID_LIMIT",
    "message": "limit must be an integer between 1 and 10"
  }
}
```

### Authentication Required

**Status:** `401 Unauthorized`

```json
{ "status": "failed", "reason": "authentication required" }
```

### Internal Server Error

**Status:** `500 Internal Server Error`

```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "Unable to aggregate tag trends."
  }
}
```

## Related Endpoints

- `GET /tags` — all-time counts per tag (no time dimension).
- `GET /tags/<tag>/audits` — the reports carrying one tag.
- `GET /audits/risk-over-time` — severity per period, the sibling chart.
- `GET /tags/top` — proposed; a single-range ranking, not a series.
