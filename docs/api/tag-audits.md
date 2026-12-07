# GET /tags/{tag}/audits API Contract

## Status

Implemented. Powers the tag detail page (`web/client/app/src/pages/TagPage.tsx`)
via `web/client/app/src/api/tags.ts`. Tests: `web/server/app/test_tags_api.py`
and `web/client/app/tests/tags-api.test.mjs`.

## Purpose

Returns the audit reports that carry a single tag, ordered newest first. Backs
the `/tag/<tagname>` page, whose slug is produced by lowercasing the tag name
and replacing non-alphanumeric runs with hyphens (`Information Technology` →
`information-technology`).

The response also echoes the resolved tag, so the page can render the server's
display casing instead of guessing it from the URL.

## Request

**Method:** `GET`
**Path:** `/tags/{tag}/audits`

### Path Parameters

| Parameter | Type | Required | Description |
|---|---|---|---|
| `tag` | string | Yes | Tag name or slug. Resolution applies the same normalization as the client's `tagSlug()`: NFKD-normalize, strip combining marks (`Sécurité` → `securite`), lower-case, collapse non-alphanumeric runs to one hyphen. A hand-typed URL therefore resolves to the same page. |

### Query Parameters

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `page` | integer | No | `1` | Page number to return. Must be 1 or greater. |
| `limit` | integer | No | `20` | Number of reports per page. Must be between 1 and 100. |
| `sort` | enum | No | `audit_date` | Column to order by: `title`, `audit_url`, `risk_level`, `audit_date`, or `created_at`. |
| `order` | enum | No | `desc` | `asc` or `desc`, case-insensitive. |
| `filter_field` | string | No | — | Column to filter on. Repeatable; see [Filtering](#filtering). |
| `filter_operator` | string | No | — | Operator for the matching `filter_field`. Repeatable. |
| `filter_value` | string | No | — | Value for the matching filter. Omitted for `isEmpty`/`isNotEmpty`. |

Sorting is server-side because the page is paginated here: ordering the rows a
single page happens to hold would reorder 20 of N reports and look broken.

An unrecognised `sort` or `order` does **not** return `400` — the request still
has valid content, so it falls back to the default and the response reports what
was actually applied in `sort`. An unknown `sort` also discards `order`, since
honouring a direction for a column the caller did not name is misleading.

## Filtering

Filters narrow the tag's reports; they can never widen the result, because the
tag restriction and the filters are combined with `AND`. They apply to the count
as well as the page, so `pagination.total_items` describes the filtered subset.

The wire format matches `GET /audits/recent` (see `audits-recent.md`): three
parallel, repeated parameters, one entry per filter, in order.

```http
GET /tags/inventory/audits?filter_field=risk_level&filter_operator=is&filter_value=HIGH
```

| `filter_field` | Supported `filter_operator` values |
|---|---|
| `title` | `contains`, `doesNotContain`, `equals`, `doesNotEqual`, `startsWith`, `endsWith`, `isEmpty`, `isNotEmpty` |
| `audit_url` | `contains`, `doesNotContain`, `equals`, `doesNotEqual`, `startsWith`, `endsWith`, `isEmpty`, `isNotEmpty` |
| `risk_level` | `is`, `not`, `isEmpty`, `isNotEmpty` |
| `audit_date` | `is`, `after`, `onOrAfter`, `before`, `onOrBefore` |
| `created_at` | `is`, `after`, `onOrAfter`, `before`, `onOrBefore` |

Unlike `sort`, a bad filter **does** return `400` (`INVALID_FILTER`): quietly
ignoring it would show unfiltered reports under a filter the user believes is
active. `tags` is not filterable — it is a relation, not a column — so the
client marks that column non-filterable.

`audit_url` filters as literal text against the stored URL, which is what makes
a host search work in the UI: the column *displays* `seattle.gov`, and
`contains "seattle.gov"` matches any report from that host. The value compared is
the full URL, so `startsWith` sees the scheme (`startsWith "https://"`).

## Sort Order

Default ordering:

1. `audit_date` descending, so the newest report appears first.
2. `audit_id` in the same direction when two reports share a date. With UUID
   identifiers this is a deterministic tiebreak, not insertion order.

`risk_level` sorts by **severity**, not alphabetically, so `HIGH` ranks above
`LOW`. The database ENUM order defines it.

The response always includes a `sort` object describing the ordering applied,
which may differ from the request:

```json
"sort": { "sort": "audit_date", "order": "desc" }
```

## Successful Response

**Status:** `200 OK`

```json
{
  "data": [
    {
      "audit_id": "00000000-0000-4000-8000-000000000042",
      "title": "FY 2026 Procurement Audit",
      "audit_date": "2026-09-15T00:00:00",
      "created_at": "2026-09-30T14:25:00",
      "risk_level": "MEDIUM",
      "audit_url": "https://example.gov/reports/fy2026-procurement.pdf",
      "tags": ["Procurement", "Regulatory Compliance"]
    }
  ],
  "tag": {
    "tag_id": 10,
    "name": "Regulatory Compliance",
    "description": "Specific laws, regulations or externally mandated standards are an explicit objective or substantial testing focus.",
    "boundary": "Internal policy or contract testing alone does not qualify. Label scope, including compliant findings; do not infer illegality."
  },
  "pagination": {
    "page": 1,
    "limit": 20,
    "total_items": 2,
    "total_pages": 1
  }
}
```

Each entry in `data` is the same row shape `GET /audits/recent` returns, so both
lists share one table implementation and one validator
(`web/client/app/src/api/auditRow.ts`).

| Field | Type | Meaning |
|---|---|---|
| `audit_id` | string or legacy number | Opaque report identifier. |
| `title` | string | Report title. |
| `audit_date` | string | Stored audit date and time, `YYYY-MM-DDTHH:MM:SS`. |
| `created_at` | string | Record insertion time, same format. |
| `risk_level` | string or `null` | `INFO`, `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`, or `null` when unclassified. |
| `audit_url` | string | Link to the original audit document. Empty (`""`) when none was recorded. |
| `tags` | array of strings | Every tag on the report, ordered by name, so tags are navigable without a second request. |

`audit_url` matches the detail endpoint's field of the same name, so a row can
render a source link without a second request. The value is **not** guaranteed to
be a well-formed absolute URL: it is stored text. The client renders only
`http`/`https` values as a link and displays the host, so an unusable stored
value degrades to an empty cell instead of a dead or unsafe anchor.

`tag` echoes the resolved tag: `tag_id`, display `name`, and the tagging rule
(`description` = inclusion, `boundary` = exclusion). The rule travels with the
response so the page can explain what the tag means above the list it selected,
without a second request. Either field may be `null`.

## Empty Response

A valid tag with no matching reports returns `200 OK` with an empty `data`
array. This is distinct from an unknown tag, which returns `404`.

```json
{
  "data": [],
  "tag": {
    "tag_id": 1,
    "name": "Inventory",
    "description": "Stock, consumable supplies and non-capital small equipment: counts, custody, distribution and safeguarding.",
    "boundary": "Includes small durable items below the fixed-asset threshold; exclude capital-asset lifecycle planning."
  },
  "pagination": {
    "page": 1,
    "limit": 20,
    "total_items": 0,
    "total_pages": 0
  }
}
```

A page past the end behaves the same way: `200` with empty `data` and the real
totals, so the client can step back to the last populated page.

## Error Responses

### Unknown Tag

**Status:** `404 Not Found`

```json
{
  "error": {
    "code": "TAG_NOT_FOUND",
    "message": "No tag matches \"does-not-exist\""
  }
}
```

The page renders a "Tag not found" state with links to known tags.

### Invalid Pagination

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "INVALID_PAGINATION",
    "message": "page must be at least 1 and limit must be between 1 and 100"
  }
}

### Invalid Filter

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "INVALID_FILTER",
    "message": "operator 'is' is not supported for title; use one of contains, doesNotContain, equals, doesNotEqual, startsWith, endsWith, isEmpty, isNotEmpty"
  }
}
```

### Not Authenticated

**Status:** `401 Unauthorized`

### Internal Server Error

**Status:** `500 Internal Server Error`

```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "Unable to retrieve audits for tag"
  }
}
```

## Related Endpoint

`GET /tags/top` (see `tags-top.md`) lists the most common tags with report
counts and is the natural source for the `/tags` index.
