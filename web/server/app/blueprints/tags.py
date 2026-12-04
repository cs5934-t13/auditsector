"""Tag routes: the `/tags` index, per-tag report lists, and the tag trend.

Transport only — the SQL and slug rules live in `services/tags/tags.py`, and
the trend bucket arithmetic lives in `services/audits/audits.py`.
"""

from urllib.parse import unquote

import pymysql
from flask import Blueprint, request

import routing
from auth import login_required
from services import audit_filters
from services.audits import audits as audit_service
from services.tags import tags as tag_service

bp = Blueprint("tags", __name__)

#: Default and maximum number of tag series the trend endpoint returns.
#:
#: The maximum is 10 because the client's categorical palette
#: (`content/tagTrend.ts::TAG_SERIES_COLORS`) has exactly 10 distinguishable
#: entries; beyond that the legend starts reusing colors and two different tags
#: would draw in the same hue. Raising this needs a bigger palette first.
DEFAULT_TREND_LIMIT = 8
MAX_TREND_LIMIT = 10


@bp.route("/tags", methods=["GET"])
@login_required
def get_tag_index():
    """Every tag with its report count, for the `/tags` index page.

    Returns the aggregate the index needs: one entry per tag, including tags
    that have no reports yet (count 0), ordered in seed/taxonomy order, with
    the tagging rule (`description` inclusion, `boundary` exclusion).
    """
    try:
        return {"data": tag_service.list_with_counts()}, 200
    except pymysql.MySQLError:
        return routing.error_response(
            "INTERNAL_SERVER_ERROR",
            "Unable to retrieve tags.",
            500,
        )


@bp.route("/tags/over-time", methods=["GET"])
@login_required
def get_tags_over_time():
    """Reports per tag for each bucket in a date range.

    Backs the homepage "Tag trends" chart. Buckets are keyed on `audit_date`
    (the report's own publication date) so the series follows report timelines,
    matching `GET /audits/risk-over-time`.

    Only the `limit` most-used tags in the range are returned as series, ranked
    by their whole-range totals; the ranking is echoed so the client can label
    and colour the lines in a stable order.
    """
    try:
        start, end, interval, buckets = audit_service.parse_range(
            request.args, audit_service.TAG_TREND_INTERVALS
        )
    except ValueError as invalid:
        return routing.error_response("INVALID_DATE_RANGE", str(invalid), 400)

    try:
        limit = int(request.args.get("limit", DEFAULT_TREND_LIMIT))
    except ValueError:
        return routing.error_response(
            "INVALID_LIMIT",
            f"limit must be an integer between 1 and {MAX_TREND_LIMIT}",
            400,
        )

    if not 1 <= limit <= MAX_TREND_LIMIT:
        return routing.error_response(
            "INVALID_LIMIT",
            f"limit must be an integer between 1 and {MAX_TREND_LIMIT}",
            400,
        )

    try:
        return audit_service.tag_over_time(
            interval, start, end, buckets, limit
        ), 200
    except pymysql.MySQLError:
        return routing.error_response(
            "INTERNAL_SERVER_ERROR",
            "Unable to aggregate tag trends.",
            500,
        )


@bp.route("/tags/<string:tag>/audits", methods=["GET"])
@login_required
def get_tag_audits(tag):
    """Audit reports carrying one tag, newest first.

    `<tag>` may be the display name or the client's slug
    (`information-technology`); `tag_service.resolve` applies the same
    normalization the client uses, so a hand-typed URL still resolves.

    The converter is `string`, not `path`: a tag slug can never contain a `/`,
    and Werkzeug ignores `strict_slashes` on `path:` rules (the converter's
    greedy match swallows the trailing slash), which made
    `/tags/inventory/audits/` a hard 404.

    A tag with no reports returns `200` and an empty page. An unknown tag is a
    `404`, so the page can offer alternative tags instead of implying the tag
    exists but is unused.
    """
    try:
        page, limit = routing.read_pagination_args()
    except ValueError:
        return routing.error_response(
            "INVALID_PAGINATION",
            "page must be at least 1 and limit must be between 1 and 100",
            400,
        )

    # A bad `sort`/`order` falls back to the default instead of a 400: the page
    # still has valid content, and the response echoes what was applied so the
    # client can correct its header state.
    #
    # A bad *filter* is a 400, because falling back would show unfiltered rows
    # under a filter panel the user believes is active.
    try:
        filters = audit_filters.from_args(request.args)
    except ValueError as invalid:
        return routing.error_response("INVALID_FILTER", str(invalid), 400)

    try:
        resolved, rows, total_items, tags_by_audit, applied = tag_service.audit_page(
            tag,
            limit,
            (page - 1) * limit,
            sort=request.args.get("sort"),
            order=request.args.get("order"),
            filters=filters,
        )
    except pymysql.MySQLError:
        return routing.error_response(
            "INTERNAL_SERVER_ERROR",
            "Unable to retrieve audits for tag.",
            500,
        )

    if resolved is None:
        return routing.error_response(
            "TAG_NOT_FOUND",
            f'No tag matches "{unquote(tag)}"',
            404,
        )

    return {
        "data": [
            audit_service.serialize_row(row, tags_by_audit.get(row["audit_id"], []))
            for row in rows
        ],
        # The tagging rule travels with the tag so the page can explain what the
        # tag means next to the reports it selected.
        "tag": {
            "tag_id": resolved["tag_id"],
            "name": resolved["name"],
            "description": resolved.get("description"),
            "boundary": resolved.get("boundary"),
        },
        "pagination": routing.paginate(total_items, page, limit),
        # The ordering actually applied, so the client's sort indicators always
        # match what the server returned.
        "sort": applied,
    }, 200
