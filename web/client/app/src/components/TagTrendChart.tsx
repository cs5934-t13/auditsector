import { useState } from 'react';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import type { SxProps, Theme } from '@mui/material/styles';
import { LineChart } from '@mui/x-charts/LineChart';
import ChartPanel from './ChartPanel';
import TagLimitSelect from './TagLimitSelect';
import type { TagTrendInterval } from '../api/tagTrends';
import { useTagTrend } from '../hooks/useTagTrend';
import {
  DEFAULT_TAG_TREND_LIMIT,
  TAG_TREND_INTERVAL_OPTIONS,
  tagSeriesColor,
} from '../content/tagTrend';
import type { HomeActivityApiError } from '../api/homeActivity';

/** Plot height, excluding the axis labels MUI X adds around it. */
const CHART_HEIGHT = 280;

/** Heading id, also used to name the homepage section that wraps this panel. */
export const TAG_TREND_HEADING_ID = 'tag-trends-heading';

interface TagTrendChartProps {
  sx?: SxProps<Theme>;
}

/**
 * Line chart of reports per tag over time.
 *
 * Loads live aggregates from `GET /api/tags/over-time`. Every tag in the shared
 * `tags` table can become a series; the endpoint ranks them by report volume and
 * returns only the most-used few, so the legend stays readable. `counts` is
 * sparse on the wire and densified by the API module, so each series array
 * lines up exactly with the x axis.
 *
 * The interval toggle re-requests with a window sized for that interval
 * (`utils/tagTrendRange.ts`), so Weekly shows 12 weeks rather than 52 points.
 *
 * Accessibility: MUI X owns the chart's accessible name and description via
 * `title` and `desc`. Do not set `aria-labelledby` here — DOM props land on the
 * inner SVG layer, which MUI X marks `aria-hidden`. The summary line restates
 * the headline numbers as text.
 */
export default function TagTrendChart({ sx }: TagTrendChartProps) {
  const [interval, setInterval] = useState<TagTrendInterval>('MONTH');
  const [limit, setLimit] = useState<number>(DEFAULT_TAG_TREND_LIMIT);
  const { state, retry } = useTagTrend(interval, limit);

  const trend = state.status === 'ready' ? state.data : null;
  const points = trend?.points ?? [];
  const tags = trend?.tags ?? [];
  const loading = state.status === 'loading';

  const summary = trend
    ? summarize(trend.points.length, tags.length, trend.available, interval)
    : 'Audit reports by tag over time.';

  // `ChartPanel` types its error as the home-activity error, but both errors
  // carry the same `message`/`status` shape, so a structural cast is safe.
  const error =
    state.status === 'error'
      ? (state.error as unknown as HomeActivityApiError)
      : undefined;

  return (
    <ChartPanel
      id="tag-trends"
      headingId={TAG_TREND_HEADING_ID}
      title="Tag trends"
      summary={summary}
      loading={state.status === 'loading'}
      error={error}
      onRetry={retry}
      pointCount={points.length}
      emptyMessage="Tagged reports will appear here once reports are scanned and tagged."
      sx={sx}
      // The controls belong with the framing, above the plot, so they stay
      // reachable while the chart is loading or has failed.
      control={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <IntervalToggle
            value={interval}
            onChange={setInterval}
            disabled={loading}
          />
          <TagLimitSelect
            value={limit}
            onChange={setLimit}
            // Changing the series count mid-flight would stack requests whose
            // rankings disagree; wait for the current one to land.
            disabled={loading}
          />
        </Stack>
      }
    >
      <LineChart
        height={CHART_HEIGHT}
        // Many series, so the legend is what names each color. Hide it only
        // when there is nothing to name.
        hideLegend={tags.length === 0}
        series={tags.map((tag, index) => ({
          label: tag,
          data: points.map((point) => point.counts[tag] ?? 0),
          color: tagSeriesColor(index),
          curve: 'linear',
          valueFormatter: (value: number | null) =>
            value == null ? '—' : `${value.toLocaleString()} reports`,
        }))}
        xAxis={[{ data: points.map((point) => point.label), scaleType: 'point' }]}
        yAxis={[{ width: 44 }]}
        grid={{ horizontal: true }}
        // Fill the panel width; without this MUI X falls back to a fixed width
        // and the plot stops changing size with the panel.
        sx={{ width: '100%' }}
        title="Tag trends"
        desc={summary}
      />
    </ChartPanel>
  );
}

/** One-line summary naming how many series and periods are shown. */
function summarize(
  periods: number,
  series: number,
  available: number,
  interval: TagTrendInterval,
): string {
  const cadence = interval === 'WEEK' ? 'week' : interval === 'YEAR' ? 'year' : 'month';
  const periodsLabel = `${periods} ${cadence}${periods === 1 ? '' : 's'}`;
  if (series === 0) {
    return `No tags have reports in the last ${periodsLabel}.`;
  }
  // Says "8 of 14" when the list was truncated, so a reader never mistakes the
  // drawn series for the complete set of tags.
  const shown = available > series ? `${series} of ${available}` : `${series}`;
  const noun = available === 1 ? 'tag' : 'tags';
  return `Reports per ${cadence} for the ${shown} most-used ${noun}, newest last. ${periodsLabel} shown.`;
}

interface IntervalToggleProps {
  value: TagTrendInterval;
  onChange: (value: TagTrendInterval) => void;
  disabled?: boolean;
}

/**
 * Segmented control for the bucket size.
 *
 * An exclusive `ToggleButtonGroup` is correct here (unlike the rich-text
 * toolbar): one interval is selected at a time and `onChange` receives a single
 * value, not an array. MUI passes `null` when the active button is clicked
 * again, which is ignored so a reporter cannot deselect into an invalid state.
 */
function IntervalToggle({ value, onChange, disabled }: IntervalToggleProps) {
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={value}
      disabled={disabled}
      onChange={(_, next: TagTrendInterval | null) => {
        if (next !== null) onChange(next);
      }}
      aria-label="Time interval"
    >
      {TAG_TREND_INTERVAL_OPTIONS.map((option) => (
        <ToggleButton key={option.interval} value={option.interval}>
          <Stack component="span" sx={{ alignItems: 'center', px: 0.5 }}>
            {option.label}
          </Stack>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
