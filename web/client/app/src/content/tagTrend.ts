/**
 * Presentation metadata for the tag trend chart.
 *
 * Labels and colors only; the data comes from `api/tagTrends.ts`.
 */
import type { TagTrendInterval } from '../api/tagTrends.ts';
import type { ActivityInterval } from '../api/homeActivity.ts';
import type { IntervalOption } from '../components/IntervalToggle.tsx';

/** One selectable interval and its button label. */
export interface TagTrendIntervalOption {
  interval: TagTrendInterval;
  /** Button text. */
  label: string;
  /** One line for the button's accessible name / tooltip. */
  description: string;
}

/** Interval buttons, coarsest last so the control reads left to right. */
export const TAG_TREND_INTERVAL_OPTIONS: readonly TagTrendIntervalOption[] = [
  { interval: 'WEEK', label: 'Weekly', description: 'Reports per tag, weekly.' },
  { interval: 'MONTH', label: 'Monthly', description: 'Reports per tag, monthly.' },
  { interval: 'YEAR', label: 'Yearly', description: 'Reports per tag, yearly.' },
];

/**
 * Selectable series counts.
 *
 * Capped at 10 to match the size of `TAG_SERIES_COLORS`: past that the palette
 * cycles and two tags would draw in the same color, which defeats the legend.
 */
export const TAG_TREND_LIMIT_OPTIONS = [3, 5, 8, 10] as const;

/** Default series count, matching the server's `DEFAULT_TREND_LIMIT`. */
export const DEFAULT_TAG_TREND_LIMIT = 8;

/**
 * Categorical colors for tag series, in a fixed order.
 *
 * Chosen to stay distinguishable on the white panel and, in most pairs, for
 * common forms of color blindness. Color is never the only signal: the legend
 * carries the tag name next to each swatch, and the summary line names the top
 * series, so a reader who cannot separate two hues can still read the chart.
 */
export const TAG_SERIES_COLORS: readonly string[] = [
  '#0B4F6C',
  '#9A3A00',
  '#1E6B4F',
  '#6A3D9A',
  '#2E5EAA',
  '#8A6D00',
  '#8C1D18',
  '#0F766E',
  '#5D4037',
  '#3A6B8A',
];

/** Color for series at `index`, cycling if there are more series than colors. */
export function tagSeriesColor(index: number): string {
  return TAG_SERIES_COLORS[index % TAG_SERIES_COLORS.length];
}

/**
 * Interval buttons for the published-activity chart.
 *
 * Monthly and yearly only: this chart compares publication cadence year over
 * year, and a weekly or daily view of a back catalogue is mostly zeros. `YEAR`
 * is accepted by `/audits/published-over-time` but rejected by the risk and scan
 * endpoints, so this list is chart-specific rather than shared.
 */
export const PUBLISHED_INTERVAL_OPTIONS: readonly IntervalOption<ActivityInterval>[] = [
  { interval: 'MONTH', label: 'Monthly', description: 'Reports published per month.' },
  { interval: 'YEAR', label: 'Yearly', description: 'Reports published per year.' },
];
