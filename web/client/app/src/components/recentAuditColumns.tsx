import Link from '@mui/material/Link';
import type { GridColDef } from '@mui/x-data-grid';
import { Link as RouterLink } from 'react-router-dom';
import RiskLevelChip from './RiskLevelChip';
import TagLinks from './TagLinks';
import { sourceHost } from './sourceUrl';
import type { RecentAuditRecord } from '../content/recentReports';
import { formatStoredDate, formatStoredDateTimeShort } from '../utils/formatDate';
import { auditReportPath } from '../routes';
import { BODY_LINK_SX } from '../theme';

/**
 * Compact cell renderers for the two date columns, which are different kinds.
 *
 * `created_at` is an instant (when the fetcher inserted the row), so it is
 * converted into the viewer's zone. `audit_date` is a calendar date — the day
 * the report was published — so it stays pinned to UTC; converting it would
 * shift the day backwards for anyone west of Greenwich.
 */
function formatAddedDateTime(value: string): string {
  return formatStoredDateTimeShort(value);
}

function formatPublishedDate(value: string): string {
  return formatStoredDate(value);
}

/**
 * Columns shared by every recent-audits grid.
 *
 * The homepage panel and the paginated Audit Reports table render the same
 * server shape, so the definitions live here rather than being duplicated and
 * allowed to drift.
 */
export const recentAuditColumns: GridColDef<RecentAuditRecord>[] = [
  {
    field: 'title',
    headerName: 'Title',
    flex: 1,
    minWidth: 260,
    // The title is the row's link to the report detail page. A real anchor
    // (rather than a row click handler) keeps the grid keyboard accessible,
    // openable in a new tab, and announced as a link.
    renderCell: ({ row }) => (
      <Link component={RouterLink} to={auditReportPath(row.audit_id)} sx={BODY_LINK_SX}>
        {row.title}
      </Link>
    ),
  },
  {
    field: 'risk_level',
    headerName: 'Risk level',
    width: 124,
    // Sort by severity rather than alphabetically; the server already orders by
    // recency, so this only matters when a user sorts this column.
    sortComparator: (a, b) => riskRankOf(a) - riskRankOf(b),
    renderCell: ({ row }) => <RiskLevelChip level={row.risk_level} />,
  },
  {
    field: 'tags',
    headerName: 'Tags',
    flex: 1,
    minWidth: 170,
    sortable: false,
    // Tags come from `audit_tags`, a many-to-many relation, so filtering them
    // needs an EXISTS subquery the list endpoints do not offer. Marking the
    // column non-filterable keeps the UI from implying it can.
    filterable: false,
    renderCell: ({ row }) =>
      row.tags.length > 0 ? <TagLinks tags={row.tags} /> : null,
  },
  {
    field: 'audit_url',
    headerName: 'Source',
    width: 200,
    // A URL is not a searchable column: `contains` on a link matches scheme and
    // path boilerplate as often as it matches a real distinction. It sorts as
    // text, which groups reports by host, and that is the useful ordering.
    filterable: false,
    // The cell shows the host, but the column's value stays the full URL.
    //
    // This deliberately uses `renderCell` and NOT `valueGetter`/`valueFormatter`.
    // MUI's CSV and Print serializers write `formattedValue`, which is what
    // those two props change. Reducing the value there meant a download silently
    // replaced every source link with a bare hostname — data loss, not a display
    // choice. `renderCell` affects only what is painted, so the export keeps the
    // URL it needs to be useful.
    renderCell: ({ row }) => {
      const host = sourceHost(row.audit_url);
      if (!host) return null;
      return (
        <Link
          href={row.audit_url.trim()}
          target="_blank"
          // The report is a third-party document; `noopener` stops it touching
          // this window, `noreferrer` keeps the referrer out of its logs.
          rel="noopener noreferrer"
          sx={BODY_LINK_SX}
        >
          {host}
        </Link>
      );
    },
  },
  {
    field: 'audit_date',
    headerName: 'Published',
    width: 160,
    valueFormatter: (value: string) => formatPublishedDate(value),
  },
  {
    field: 'created_at',
    headerName: 'Added (your time)',
    width: 190,
    valueFormatter: (value: string) => formatAddedDateTime(value),
  },
];

/** Severity rank, so unrated sorts below INFO. */
function riskRankOf(level: RecentAuditRecord['risk_level']): number {
  return level ? ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].indexOf(level) + 1 : 0;
}
