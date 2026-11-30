# POST /sources API Contract

## Purpose

Save an audit-source URL and its scan frequency as a schedule.

## Request

**Method:** `POST`
**Backend path:** `/sources`
**Browser-facing path:** `/api/sources`

### Authentication

Requires a signed-in Flask session. The backend uses the session's
username to determine the schedule's creator.

The browser must send the session cookie with the request.
A username stored in Session Storage does not authenticate the request.

### Query Parameters

| Parameter | Type | Required | Default | Description |
| --------- | ---- | -------- | ------- | ----------- |
| user | string | No | Session username | Deprecated. Omit it; a nonempty value must match the signed-in username. |
| source | string | Yes | None | Audit-source URL using HTTP or HTTPS. |
| type | string | No | Unclassified (legacy) | COLLECTION is accepted, case-insensitively. SINGLE is recognized but currently unsupported. |
| frequency | string | No | WEEKLY | HOURLY, DAILY, WEEKLY, or MONTHLY. Case-insensitive. |

An empty `user` parameter is treated as omitted. A supplied empty or unknown
`type` returns `400 INVALID_SOURCE_TYPE`. `type=SINGLE` returns
`400 UNSUPPORTED_SOURCE_TYPE` without saving anything: single-report processing
is not implemented. `type=COLLECTION` retains the supported-source checks and
the same frequency choices; it does not enable arbitrary collection URLs.

Omitting `type` preserves existing clients and the existing response shape.
Explicit collection requests store `source_type = 'COLLECTION'` and return
`"source_type": "COLLECTION"` alongside the other saved-source fields. Older
records remain SQL NULL (unclassified); their URLs are not used to guess a type.

### Browser Example

Run after signing in through the same origin:

```javascript
const response = await fetch(
  '/api/sources?' + new URLSearchParams({
    source: 'https://www.seattle.gov/city-auditor/reports',
    type: 'COLLECTION',
  }),
  {
    method: 'POST',
    credentials: 'same-origin',
  },
);

const result = await response.json();
```

### Supported Sources

The URL must be one a scanner can collect. `supported_sources.py` at the
repository root is the authoritative list; the endpoint refuses anything else with
`400 UNSUPPORTED_SOURCE` and names the accepted URLs in the message.

Rejecting here is deliberate: it means a stored schedule is always scannable, so
`GET /schedules` never has to re-derive support from the URL.

## Successful Response

**Status:** `201 Created`

```json
{
  "data": [
    {
      "schedule_id": 1,
      "created_by": 3,
      "source_link": "https://www.seattle.gov/city-auditor/reports",
      "source_type": "COLLECTION",
      "scan_frequency": "WEEKLY",
      "spider": "seattle_wa"
    }
  ]
}
```

`created_by` is the database ID of the signed-in user.

`spider` names the scanner that will collect it, so the client can confirm the
source is understood without checking its own copy of the allow-list.

This response confirms the schedule was saved. It does not confirm
that a scan has run.

## Existing database upgrade (AW-95)

Fresh databases get the nullable `source_type` column from `init_schedules.sql`.
For existing databases, the normal data initializer adds it through its existing
`LATE_COLUMNS` mechanism. Back up before running that initializer. It preserves
existing records, IDs, frequencies, scan states, and timestamps; old types stay
NULL. No separate migration command or volume reset is needed.

Apply the schema upgrade before sending typed requests. An unmigrated database
still accepts legacy untyped requests; typed inserts return the existing generic
database-error response until the column is added.

## Error Responses

### Authentication Required

**Status:** `401 Unauthorized`

```json
{
  "reason": "authentication required",
  "status": "failed"
}
```

### Conflicting Username

**Status:** `403 Forbidden`

Returned when a nonempty optional `user` parameter differs from the session username.

```json
{
  "error": {
    "code": "USER_MISMATCH",
    "message": "The 'user' parameter must match the signed-in user."
  }
}
```

### Missing Source

**Status:** `400 Bad Request`

```json
{
  "error": {
    "code": "MISSING_SOURCE",
    "message": "No source given in API call."
  }
}
```

Other validation errors return `400 Bad Request`:

| Code | Meaning |
| ---- | ------- |
| INVALID_SOURCE_TYPE | Type must be SINGLE or COLLECTION; an empty value is invalid. |
| UNSUPPORTED_SOURCE_TYPE | Single-report processing is not implemented. No record was saved. |
| UNSUPPORTED_SOURCE | No registered scanner supports this URL. |
| INVALID_SOURCE | Source must be a valid HTTP or HTTPS URL. |
| INVALID_FREQUENCY | Frequency must be HOURLY, DAILY, WEEKLY, or MONTHLY. |
| INVALID_USER | The session username no longer exists in the database. |

### Internal Server Error

Database failures return `500 Internal Server Error`.
```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "Unable to connect to or update the database."
  }
}
```
