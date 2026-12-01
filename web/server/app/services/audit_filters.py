"""Column filters for the audit-report list endpoints.

`GET /audits/recent` and `GET /tags/<tag>/audits` both feed an MUI X Data Grid
running in `filterMode="server"`, so the grid never sees more than one page and
cannot filter anything itself. The filter model therefore travels to the server
and is compiled into SQL here.

Two rules shape this module:

1. **Whitelist, never interpolation.** Column names and operators come from the
   tables below; request text only ever becomes a bound parameter. An unknown
   field or operator raises `ValueError` instead of being ignored — silently
   dropping a filter would show a user unfiltered data that looks filtered.
2. **Same filter, same meaning everywhere.** Both endpoints share this compiler,
   so a filter behaves identically on the tag page and the full report list.

Wire format is three parallel, repeated query parameters:

    ?filter_field=title&filter_operator=contains&filter_value=procurement
    &filter_field=risk_level&filter_operator=is&filter_value=HIGH

Parallel lists rather than a packed `field:operator:value` string because
values are user text and may legitimately contain any delimiter we might pick
(titles contain colons and commas, and timestamp values contain colons).
"""

from datetime import datetime

#: Risk levels, in severity order. Mirrors the `risk_level` ENUM.
RISK_LEVELS = ("INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL")

#: Columns a caller may filter on, and the operators each one accepts.
#:
#: `tags` is deliberately absent: it is a many-to-many relation, not a column,
#: so filtering it needs an `EXISTS` subquery rather than a `WHERE`. The client
#: marks that column non-filterable instead of offering a control the API
#: cannot honour.
#:
#: `audit_url` is filterable as *text*: `contains` matches the host, `startsWith`
#: matches a site, and so on. Matches are literal substrings, so the scheme is
#: part of what a `startsWith` search sees (`startsWith "https://city.gov"`).
FILTERABLE = {
    "title": (
        "contains",
        "doesNotContain",
        "equals",
        "doesNotEqual",
        "startsWith",
        "endsWith",
        "isEmpty",
        "isNotEmpty",
    ),
    "audit_url": (
        "contains",
        "doesNotContain",
        "equals",
        "doesNotEqual",
        "startsWith",
        "endsWith",
        "isEmpty",
        "isNotEmpty",
    ),
    "risk_level": ("is", "not", "isEmpty", "isNotEmpty"),
    "audit_date": ("is", "after", "onOrAfter", "before", "onOrBefore"),
    "created_at": ("is", "after", "onOrAfter", "before", "onOrBefore"),
}

#: Operators that take no value, so a caller may omit `filter_value`.
VALUELESS = frozenset({"isEmpty", "isNotEmpty"})

#: `LIKE` needs these escaped or a user's literal `%` becomes a wildcard.
_LIKE_ESCAPES = {"\\": "\\\\", "%": "\\%", "_": "\\_"}


class Filter:
    """One validated filter item, ready to compile to SQL."""

    __slots__ = ("field", "operator", "value")

    def __init__(self, field, operator, value):
        self.field = field
        self.operator = operator
        self.value = value

    def __eq__(self, other):
        return (
            isinstance(other, Filter)
            and (self.field, self.operator, self.value)
            == (other.field, other.operator, other.value)
        )

    def __repr__(self):
        return f"Filter({self.field!r}, {self.operator!r}, {self.value!r})"


def _escape_like(value):
    """Escapes `LIKE` metacharacters so a filter matches literal text."""
    escaped = "".join(_LIKE_ESCAPES.get(ch, ch) for ch in value)
    return escaped


def _parse_date(value, field):
    """Parses a date or datetime filter value.

    Accepts `YYYY-MM-DD` (what a date picker sends) as well as the stored
    `YYYY-MM-DDTHH:MM:SS` form, so a filter set from either the grid or a
    hand-written URL works the same way.
    """
    text = str(value).strip()
    if not text:
        raise ValueError(f"filter value for {field} must be a date")
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        raise ValueError(
            f"filter value for {field} must be a date, YYYY-MM-DD"
        ) from None


def _coerce(field, operator, value):
    """Validates one value for its field, returning what SQL should bind."""
    if operator in VALUELESS:
        return None

    if value is None:
        raise ValueError(f"filter on {field} needs a value")

    text = str(value)
    if not text.strip():
        raise ValueError(f"filter on {field} needs a value")

    if field == "risk_level":
        level = text.strip().upper()
        if level not in RISK_LEVELS:
            raise ValueError(
                f"risk_level filter must be one of {', '.join(RISK_LEVELS)}"
            )
        return level

    if field in ("audit_date", "created_at"):
        return _parse_date(text, field)

    # `title` and `audit_url`: keep the value as given. Trimming would make
    # `startsWith " "` impossible and silently change what a user typed.
    return text


def _repeated(args, key):
    """All values supplied for `key`, in request order.

    Filters are repeated keys, so this needs `getlist` from a Werkzeug
    `MultiDict`. Plain mappings are accepted too, with a list meaning "repeated"
    and any other value meaning "supplied once", which keeps this callable from
    tests without inventing a fake MultiDict.
    """
    getlist = getattr(args, "getlist", None)
    if callable(getlist):
        return getlist(key)

    value = args.get(key)
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def from_args(args):
    """Reads and validates the filter triplets off the request args.

    Takes the args mapping rather than the request so this stays testable
    without a Flask context, matching `audits.parse_range`.

    Raises `ValueError` with a client-safe message for a malformed filter, an
    unknown column, or an operator the column does not support. Every malformed
    case is an error rather than a fallback: an ignored filter produces a page
    that looks filtered but is not, which is worse than a 400.
    """
    fields = _repeated(args, "filter_field")
    operators = _repeated(args, "filter_operator")
    values = _repeated(args, "filter_value")

    if not fields and not operators and not values:
        return []

    # `filter_value` may be shorter than the others: `isEmpty`/`isNotEmpty`
    # need no value, and a client that omits it must not shift the pairing.
    if len(fields) != len(operators) or len(values) > len(fields):
        raise ValueError(
            "each filter needs one filter_field, one filter_operator, "
            "and at most one filter_value"
        )

    filters = []
    for index, (field, operator) in enumerate(zip(fields, operators)):
        field = field.strip()
        operator = operator.strip()

        allowed = FILTERABLE.get(field)
        if allowed is None:
            raise ValueError(
                f"cannot filter on {field!r}; "
                f"filterable columns are {', '.join(FILTERABLE)}"
            )
        if operator not in allowed:
            raise ValueError(
                f"operator {operator!r} is not supported for {field}; "
                f"use one of {', '.join(allowed)}"
            )

        if operator in VALUELESS:
            filters.append(Filter(field, operator, None))
            continue

        if index >= len(values):
            raise ValueError(f"filter on {field} needs a value")

        filters.append(Filter(field, operator, _coerce(field, operator, values[index])))

    return filters


def where_clause(filters, alias="a"):
    """Compiles validated filters into a `WHERE` fragment and its parameters.

    Returns `(sql, params)` where `sql` is either `""` or a string beginning
    with `" AND "`, so callers can append it to a `WHERE` they already have.

    `alias` is the table alias the columns hang off (`"a"` for the queries that
    join `audit_headers AS a`); pass `""` for a query selecting from the table
    directly.
    """
    if not filters:
        return "", ()

    prefix = f"{alias}." if alias else ""
    clauses = []
    params = []

    for item in filters:
        column = f"{prefix}{item.field}"
        operator = item.operator
        value = item.value

        if item.field in ("title", "audit_url"):
            if operator == "isEmpty":
                clauses.append(f"({column} = '')")
            elif operator == "isNotEmpty":
                clauses.append(f"({column} <> '')")
            elif operator in ("contains", "doesNotContain", "startsWith", "endsWith"):
                # Escape first, then add the wildcards we actually want.
                escaped = _escape_like(value)
                pattern = {
                    "contains": f"%{escaped}%",
                    "doesNotContain": f"%{escaped}%",
                    "startsWith": f"{escaped}%",
                    "endsWith": f"%{escaped}",
                }[operator]
                negate = "NOT " if operator == "doesNotContain" else ""
                clauses.append(f"({column} {negate}LIKE %s)")
                params.append(pattern)
            elif operator == "equals":
                clauses.append(f"({column} = %s)")
                params.append(value)
            elif operator == "doesNotEqual":
                clauses.append(f"({column} <> %s)")
                params.append(value)
            continue

        if item.field == "risk_level":
            if operator == "isEmpty":
                clauses.append(f"({column} IS NULL)")
            elif operator == "isNotEmpty":
                clauses.append(f"({column} IS NOT NULL)")
            elif operator == "is":
                clauses.append(f"({column} = %s)")
                params.append(value)
            elif operator == "not":
                # Unrated reports are "not HIGH" as much as LOW ones are, so
                # NULL has to stay in the result rather than being dropped by
                # three-valued logic.
                clauses.append(f"({column} IS NULL OR {column} <> %s)")
                params.append(value)
            continue

        # Dates: `is` is exact equality, which for a DATETIME column means the
        # same instant rather than the same day.
        comparison = {
            "is": "=",
            "after": ">",
            "onOrAfter": ">=",
            "before": "<",
            "onOrBefore": "<=",
        }[operator]
        clauses.append(f"({column} {comparison} %s)")
        params.append(value)

    return " AND " + " AND ".join(clauses), tuple(params)


__all__ = [
    "FILTERABLE",
    "Filter",
    "RISK_LEVELS",
    "from_args",
    "where_clause",
]
