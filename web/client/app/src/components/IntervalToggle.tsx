import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import type { SxProps, Theme } from '@mui/material/styles';

/** One selectable interval and its button label. */
export interface IntervalOption<T extends string> {
  interval: T;
  /** Button text, e.g. "Monthly". */
  label: string;
  /** Sentence for the button's accessible name. */
  description: string;
}

interface IntervalToggleProps<T extends string> {
  /** Options to render, coarsest last so the control reads left to right. */
  options: readonly IntervalOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name for the group, e.g. "Time interval". */
  label: string;
  disabled?: boolean;
  sx?: SxProps<Theme>;
}

/**
 * Segmented control for a chart's bucket size.
 *
 * Shared by the tag trend and the published activity chart so the two panels
 * present the same affordance.
 *
 * An exclusive `ToggleButtonGroup` is correct here (unlike the rich-text
 * toolbar): one interval is selected at a time and `onChange` receives a single
 * value, not an array. MUI passes `null` when the active button is clicked
 * again, which is ignored so the reader cannot deselect into an invalid state.
 */
export default function IntervalToggle<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  sx,
}: IntervalToggleProps<T>) {
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={value}
      disabled={disabled}
      onChange={(_, next: T | null) => {
        if (next !== null) onChange(next);
      }}
      aria-label={label}
      sx={sx}
    >
      {options.map((option) => (
        <ToggleButton key={option.interval} value={option.interval}>
          <Stack component="span" sx={{ alignItems: 'center', px: 0.5 }}>
            {option.label}
          </Stack>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
