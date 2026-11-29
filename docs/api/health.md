# GET /health API Contract

## Purpose

Reports the health of the database, the fetcher, and the scan schedules, along
with how long the server process has been running. Intended for the
administrator system-monitoring view and for external uptime probes.

Every check reports a `status` of `up`, `degraded`, or `down`. The overall
status is the worst status among all checks (`up` < `degraded` < `down`).

## Request

**Method:** `GET`  
**Path:** `/health`  
**Auth:** None. Any caller receives the overall status and the status of each
check. Only a session belonging to an `ACTIVE` user with role `ADMIN` receives
the per-check details (see [Visibility](#visibility)).

### Example Request

```
GET /health
```

## Checks

| Check | Statuses | Meaning |
|---|---|---|
| `database` | `up`, `down` | The server can connect to MySQL and run `SELECT 1`. Connect and read timeouts are 3 seconds. |
| `database_capacity` | `up` | Total size (data + indexes) of the `auditsector` schema. Informational only. |
| `failing_schedules` | `up`, `degraded` | `degraded` when any schedule's `last_run_status` is `ERROR`. |
| `last_fetch` | `up`, `degraded` | `degraded` when no fetch has been stored in the last 24 hours, or no fetch has ever been stored. |
| `overdue_schedules` | `up`, `degraded` | `degraded` when any non-`ARCHIVE` schedule's `next_run_at` is more than 30 minutes in the past. |
| `uptime` | `up` | How long the server process has been running. Informational only. |

If the database is unreachable, only the `database` and `uptime` checks are
reported, since the other checks depend on the database.

If an individual database check fails with a query error, that check is
reported as `degraded` with an `error` message rather than failing the whole
request.

## Visibility

- **Administrators** (active session with role `ADMIN`) receive the full detail
  fields for every check, shown in the response below.
- **Everyone else**, including unauthenticated callers, receives only
  `{"status": ...}` for each check.
- When the `database` check is not `up`, every caller receives the status-only
  form, because the administrator role cannot be looked up.

## Successful Response

**Status:** `200 OK` when the overall status is `up` or `degraded`.

### Administrator

```json
{
  "data": {
    "status": "degraded",
    "checked_at": "2026-11-29T14:05:12+00:00",
    "checks": {
      "database": {
        "status": "up",
        "latency_ms": 4.2
      },
      "database_capacity": {
        "status": "up",
        "size_mb": 182.4
      },
      "failing_schedules": {
        "status": "degraded",
        "count": 1,
        "sources": [
          {
            "source_link": "https://example.gov/audits",
            "last_run_at": "2026-11-29T13:30:00"
          }
        ]
      },
      "last_fetch": {
        "status": "up",
        "last_fetch_at": "2026-11-29T13:58:41"
      },
      "overdue_schedules": {
        "status": "up",
        "count": 0
      },
      "uptime": {
        "status": "up",
        "started_at": "2026-11-28T09:00:00+00:00",
        "uptime_seconds": 104712
      }
    }
  }
}
```

### Non-administrator

```json
{
  "data": {
    "status": "degraded",
    "checked_at": "2026-11-29T14:05:12+00:00",
    "checks": {
      "database": { "status": "up" },
      "database_capacity": { "status": "up" },
      "failing_schedules": { "status": "degraded" },
      "last_fetch": { "status": "up" },
      "overdue_schedules": { "status": "up" },
      "uptime": { "status": "up" }
    }
  }
}
```

### Fields

| Field | Type | Meaning |
|---|---|---|
| `status` | enum | Overall status: the worst of all check statuses. |
| `checked_at` | string | When the checks ran, ISO 8601 in UTC with offset, to the second. |
| `checks` | object | One entry per check, keyed by check name. |
| `checks.*.status` | enum | `up`, `degraded`, or `down`. |
| `checks.*.error` | string | Present only when a check could not run (admin only). |
| `database.latency_ms` | number | Time to connect and run `SELECT 1`, in milliseconds, one decimal place. |
| `database_capacity.size_mb` | number | Schema size in megabytes, one decimal place. `0.0` if the schema has no tables. |
| `failing_schedules.count` | integer | Number of schedules whose last run ended in `ERROR`. |
| `failing_schedules.sources` | array | Those schedules, most recent run first: `source_link` and `last_run_at`. |
| `last_fetch.last_fetch_at` | string or null | Most recent `fetches.fetched_at`, or `null` if nothing has been fetched. |
| `last_fetch.minutes_since` | null | Present only when `last_fetch_at` is `null`. |
| `overdue_schedules.count` | integer | Number of active schedules more than 30 minutes past due. |
| `uptime.started_at` | string | When the server process started, ISO 8601 in UTC with offset. |
| `uptime.uptime_seconds` | integer | Seconds since `started_at`. |

Timestamps read from the database (`last_run_at`, `last_fetch_at`) are in the
database server's local time and carry no offset. `checked_at` and
`started_at` are generated by the application in UTC.

## Error Responses

### Database Down

**Status:** `503 Service Unavailable`

Returned when the overall status is `down`, which happens when the database
cannot be reached or queried. The body uses the same shape as a successful
response. Because the role lookup is skipped, all callers see the status-only
form.

```json
{
  "data": {
    "status": "down",
    "checked_at": "2026-11-29T14:05:12+00:00",
    "checks": {
      "database": { "status": "down" },
      "uptime": { "status": "up" }
    }
  }
}
```

The internal `error` message for the `database` check is either
`"Unable to connect to the database."` or `"Unable to query the database."`.

### Individual Check Failure

A check that raises a database error does not change the HTTP status by itself.
It is reported as `degraded`, so the response is `200 OK`:

```json
"last_fetch": {
  "status": "degraded",
  "error": "Unable to run this check."
}
```

## Acceptance Criteria

- Path, method, and auth behavior are defined.
- Each check, its statuses, and its thresholds are documented.
- Administrator and non-administrator response shapes are documented.
- `503` is returned only when the overall status is `down`; `degraded` returns
  `200`.
- An LLM connection check (`llm_connection`) is planned but not yet
  implemented.
