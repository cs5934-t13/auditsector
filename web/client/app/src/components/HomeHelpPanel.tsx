import { useState } from 'react';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Stack from '@mui/material/Stack';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import Typography from '@mui/material/Typography';
import RichText from './RichText';
import { useAppSettings } from '../hooks/useAppSettings';

/** Heading id, also used to name the homepage section that wraps this panel. */
export const HOME_HELP_HEADING_ID = 'home-help-heading';

/**
 * Collapsible "Help and Information" panel backed by the organization's
 * `general_help` text.
 *
 * Collapsed by default. The homepage's job is to show reports; a wall of help
 * text above them would bury every chart, but a signed-in reader still needs a
 * way to reach it, so it sits in the same place as the rest of the overview.
 *
 * The text is the same settings field an administrator edits in Settings, so
 * there is one copy. Its default explains how summaries, risk levels and tags
 * are generated, because those are model output and the reader needs that
 * context before trusting them.
 */
export default function HomeHelpPanel() {
  const { settings, isLoading } = useAppSettings();
  const [expanded, setExpanded] = useState(false);

  return (
    <Accordion
      component="section"
      aria-labelledby={HOME_HELP_HEADING_ID}
      expanded={expanded}
      onChange={(_, next) => setExpanded(next)}
      // `disableGutters` is deliberately NOT set. MUI's gutters variant supplies
      // `.expanded { margin: 16px 0 }`; without it an expanded accordion gets
      // `margin-top: 0` from `.expanded:first-of-type`, which cancelled the
      // 24px top margin the panel had while collapsed and made it jump upward
      // when opened.
      // Outlined rather than elevated: the homepage panels are all flat, and a
      // raised card here would read as more important than the charts.
      variant="outlined"
      sx={{ '&:before': { display: 'none' } }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        aria-controls="home-help-content"
        id="home-help-summary"
        sx={{ px: { xs: 2, md: 3 } }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {/*
            `ErrorOutline` is an exclamation mark inside a circle. Decorative:
            the heading text already names the panel, so the icon adds nothing
            for a screen reader. It signals "read this before trusting the AI
            fields", which the first paragraph explains.
          */}
          <ErrorOutlineIcon color="warning" fontSize="small" aria-hidden="true" />
          <Typography id={HOME_HELP_HEADING_ID} variant="h5" component="h2">
            Help and Information
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails
        // `slotProps` would be typed loosely here; the wrapper MUI renders
        // around the details reuses our `aria-controls` target as its own id,
        // which would make the id non-unique. Renaming it keeps one target.
        id="home-help-panel"
        sx={{ px: { xs: 2, md: 3 }, pt: 0, pb: 3 }}
      >
        {isLoading ? (
          <Typography variant="body2" color="text.secondary">
            Loading help…
          </Typography>
        ) : (
          <RichText value={settings.generalHelp} sx={{ maxWidth: 720 }} />
        )}
      </AccordionDetails>
    </Accordion>
  );
}
