import { useCallback, useState } from 'react';
import type { SxProps, Theme } from '@mui/material/styles';
import { LineChart } from '@mui/x-charts/LineChart';
import ChartPanel from './ChartPanel';
import IntervalToggle from './IntervalToggle';
import {
  fetchPublishedOverTime,
  type ActivityInterval,
  type ActivityRange,
  type ScanActivityPoint,
} from '../api/homeActivity';
import { useActivityData } from '../hooks/useActivityData';
import { trendRange } from '../utils/activityRange';
import { PUBLISHED_INTERVAL_OPTIONS } from '../content/tagTrend';
import { PRIMARY_CHART_COLOR } from '../theme';

/** Plot height, excluding the axis labels MUI X adds around it. */
const CHART_HEIGHT = 260;

/** Heading id, also used to name the homepage section that wraps this panel. */
export const PUBLISHED_CHART_HEADING_ID = 'published-activity-heading';

interface PublishedOverTimeChartProps {
  sx?: SxProps<Theme>;
}

/** One-line summary of the loaded series. */
function summarize(
  data: readonly ScanActivityPoint[],
  interval: ActivityInterval,
): string {
  const total = data.reduce((sum, point) => sum + point.scans, 0);
  if (data.length === 0) return 'Audit reports published over time.';
  const cadence = interval === 'YEAR' ? 'year' : 'month';
  const periods = `${data.length} ${cadence}${data.length === 1 ? '' : 's'}`;
  return `Audit reports published each ${cadence}, newest last. ${total.toLocaleString()} reports over the last ${periods}.`;
}

/**
 * Line chart of audit reports published per period.
 *
 * Loads live aggregates from `GET /api/audits/published-over-time`, which buckets
 * `audit_headers.audit_date` — the date printed on the report itself. Its
 * companion `ScanActivityChart` buckets `created_at` instead, so the two answer
 * different questions:
 *
 * - published: when the reports came out (a 2019 report lands in 2019)
 * - scanned: when we added it to the database (that same report lands today)
 *
 * A gap between the two series is expected and informative: it is the backlog
 * of older reports the scanner picked up. The default 12-month window only shows
 * reports published in that window, so a source with a deeper archive will look
 * sparse here until `start_date` is widened.
 *
 * Accessibility: MUI X owns the chart's accessible name and description via
 * `title` and `desc`. Do not set `aria-labelledby` here — DOM props land on the
 * inner SVG layer, which MUI X marks `aria-hidden`.
 */
export default function PublishedOverTimeChart({ sx }: PublishedOverTimeChartProps) {
  const [interval, setInterval] = useState<ActivityInterval>('MONTH');

  /**
   * Each interval asks for a window sized for it.
   *
   * The server default is 12 months, which would make "Yearly" a single point —
   * the same trap the tag trend hit. `trendRange` keeps 12 months or 10 years of
   * buckets so the two buttons show comparable series rather than comparable
   * date ranges.
   */
  const load = useCallback(
    (_range: ActivityRange, init: { signal: AbortSignal }) =>
      fetchPublishedOverTime({ ...trendRange(interval), interval }, init),
    [interval],
  );
  const { state, retry } = useActivityData(
    load,
    {},
    'published reports over time',
  );

  const data = state.status === 'ready' ? state.data : [];
  const summary = summarize(data, interval);
  const loading = state.status === 'loading';

  return (
    <ChartPanel
      id="published-activity"
      headingId={PUBLISHED_CHART_HEADING_ID}
      title="Reports published over time"
      summary={summary}
      loading={loading}
      error={state.status === 'error' ? state.error : undefined}
      onRetry={retry}
      pointCount={data.length}
      emptyMessage="No reports have publication dates in this period."
      sx={sx}
      control={
        <IntervalToggle
          options={PUBLISHED_INTERVAL_OPTIONS}
          value={interval}
          onChange={setInterval}
          label="Time interval"
          disabled={loading}
        />
      }
    >
      <LineChart
        height={CHART_HEIGHT}
        // One series, so a legend would only repeat the heading directly above.
        hideLegend
        series={[
          {
            label: 'Reports published',
            data: data.map((point) => point.scans),
            // Deliberately a different colour from the scan chart: the two are
            // stacked in the same column and must not read as the same measure.
            color: PRIMARY_CHART_COLOR,
            curve: 'linear',
            valueFormatter: (value: number | null) =>
              value == null ? '—' : `${value.toLocaleString()} reports`,
          },
        ]}
        xAxis={[{ data: data.map((point) => point.label), scaleType: 'point' }]}
        yAxis={[{ width: 44 }]}
        grid={{ horizontal: true }}
        // Fill the panel width; without this MUI X falls back to a fixed width
        // and the plot stops changing size with the panel.
        sx={{ width: '100%' }}
        title="Reports published over time"
        desc={summary}
      />
    </ChartPanel>
  );
}
