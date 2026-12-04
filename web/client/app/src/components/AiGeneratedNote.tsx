import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import type { SxProps, Theme } from '@mui/material/styles';

interface AiGeneratedNoteProps {
  /** What the disclaimer is about, e.g. "This summary". */
  children: ReactNode;
  /** Layout overrides for the surrounding line. */
  sx?: SxProps<Theme>;
}

/**
 * Inline note marking a value as AI-generated and fallible.
 *
 * The risk level, summary and tags are produced by a language model from the
 * report's extracted text, so they can be wrong in ways the underlying document
 * is not. The reader needs to know that *before* trusting a severity, so this
 * is visible text rather than a tooltip: a hover-only warning is unreachable on
 * touch and skippable by a screen reader.
 *
 * Rendered as a caption rather than an `Alert` on purpose. An alert on every
 * field competes with the report's own content and reads as an error, when the
 * point is provenance, not failure.
 */
export default function AiGeneratedNote({ children, sx }: AiGeneratedNoteProps) {
  return (
    <Box
      component="p"
      sx={[
        {
          display: 'flex',
          alignItems: 'flex-start',
          gap: 0.5,
          m: 0,
          mt: 0.5,
          color: 'text.secondary',
          typography: 'caption',
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <InfoOutlinedIcon
        // Decorative: the sentence itself already says what this is.
        aria-hidden="true"
        sx={{ fontSize: '1em', mt: '0.15em', flexShrink: 0 }}
      />
      <span>{children}</span>
    </Box>
  );
}
