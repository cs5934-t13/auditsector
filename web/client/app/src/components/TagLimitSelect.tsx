import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import MenuItem from '@mui/material/MenuItem';
import Select, { type SelectChangeEvent } from '@mui/material/Select';
import { TAG_TREND_LIMIT_OPTIONS } from '../content/tagTrend';

interface TagLimitSelectProps {
  /** Currently selected number of series. */
  value: number;
  onChange: (value: number) => void;
  /** Base id for the label and select, so multiple selectors can coexist. */
  id?: string;
  disabled?: boolean;
}

/** Label text shared by the visually-hidden label and the select. */
const LABEL = 'Tags shown';

/**
 * Selector for how many tag series the trend chart draws.
 *
 * Capped at 10 (`TAG_TREND_LIMIT_OPTIONS`) to match the categorical palette:
 * past that, colors repeat and the legend stops disambiguating the lines.
 *
 * The value means "up to N" — asking for 10 when only 9 tags have reports
 * returns 9. Options are therefore never disabled: the chart's summary line
 * reports the real count ("9 of 9" / "3 of 6"), so a reader is not misled into
 * thinking a greyed-out option is a broken control.
 */
export default function TagLimitSelect({
  value,
  onChange,
  id = 'tag-trend-limit',
  disabled = false,
}: TagLimitSelectProps) {
  const labelId = `${id}-label`;

  const handleChange = (event: SelectChangeEvent<number>) => {
    // MUI types a numeric select's value as string | number; the options here
    // are literal numbers, so the cast is exact rather than lossy.
    onChange(Number(event.target.value));
  };

  return (
    <FormControl size="small" disabled={disabled} sx={{ minWidth: 132 }}>
      <InputLabel id={labelId} shrink>
        {LABEL}
      </InputLabel>
      <Select<number>
        id={id}
        labelId={labelId}
        label={LABEL}
        value={value}
        onChange={handleChange}
      >
        {TAG_TREND_LIMIT_OPTIONS.map((option) => (
          <MenuItem key={option} value={option}>
            {option}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}
