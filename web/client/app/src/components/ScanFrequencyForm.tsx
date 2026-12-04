import { useState } from 'react';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormLabel from '@mui/material/FormLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Typography from '@mui/material/Typography';
import { createSource, type SavedSource, type SourceType } from '../api/sources';
import { useAuth } from '../auth/AuthContext';
import ScanFrequencySelect from './ScanFrequencySelect';
import AddSourceForm from './AddSourceForm';
import SectionPanel from './SectionPanel';
import {
  DEFAULT_SCAN_FREQUENCY,
  type ScanFrequency,
} from '../content/frequencies';

/** Saves a source and its selected frequency through the authenticated API. */
export default function ScanFrequencyForm() {
  const { user, isAuthenticated, isChecking } = useAuth();

  // A different signed-in user gets fresh form values and feedback.
  return (
    <SourceScheduleForm
      key={user?.username ?? 'anonymous'}
      canSubmit={!isChecking && isAuthenticated && Boolean(user)}
    />
  );
}

function SourceScheduleForm({ canSubmit }: { canSubmit: boolean }) {
  const [sourceType, setSourceType] = useState<SourceType>('COLLECTION');
  const [savedSource, setSavedSource] = useState<SavedSource | null>(null);
  const [frequency, setFrequency] = useState<ScanFrequency>(
    DEFAULT_SCAN_FREQUENCY,
  );

  return (
    <SectionPanel
      component="section"
      aria-labelledby="scan-frequency-heading"
      sx={{ mt: 3 }}
    >
      <Typography
        id="scan-frequency-heading"
        variant="h6"
        component="h3"
        gutterBottom
      >
        Add source
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Add a supported collection and choose how often to check for new reports.
      </Typography>

      <Stack spacing={2.5} sx={{ maxWidth: 560 }}>
        {!canSubmit && (
          <Alert severity="info">Sign in before adding a source.</Alert>
        )}
        <AddSourceForm
          disabled={!canSubmit}
          submitDisabled={sourceType === 'SINGLE'}
          submitLabel="Save source"
          onSubmit={async ({ sourceUrl }) => {
            setSavedSource(null);
            const result = await createSource({ sourceUrl, frequency, sourceType });
            setSavedSource(result);
          }}
          onChange={() => setSavedSource(null)}
          onCancel={() => {
            setSavedSource(null);
            setFrequency(DEFAULT_SCAN_FREQUENCY);
            setSourceType('COLLECTION');
          }}
          renderExtraFields={(isDisabled) => (
            <Stack spacing={2.5}>
              <FormControl disabled={isDisabled}>
                <FormLabel id="source-type-label">Source type</FormLabel>
                <RadioGroup
                  row
                  name="sourceType"
                  aria-labelledby="source-type-label"
                  value={sourceType}
                  onChange={(_, value) => {
                    if (value === 'SINGLE' || value === 'COLLECTION') {
                      setSourceType(value);
                      setSavedSource(null);
                    }
                  }}
                >
                  <FormControlLabel value="COLLECTION" control={<Radio />} label="Collection" />
                  <FormControlLabel value="SINGLE" control={<Radio />} label="Single report" />
                </RadioGroup>
              </FormControl>
              {sourceType === 'COLLECTION' ? (
                <ScanFrequencySelect
                  value={frequency}
                  disabled={isDisabled}
                  onChange={(value) => {
                    setFrequency(value);
                    setSavedSource(null);
                  }}
                />
              ) : (
                <Alert severity="info">
                  Single reports are not supported yet. Choose Collection to save a source.
                </Alert>
              )}
            </Stack>
          )}
        />

        <div role="status" aria-live="polite" aria-atomic="true">
          {savedSource && (
            <Typography color="success.main" sx={{ overflowWrap: 'anywhere' }}>
              Source saved: {savedSource.source_link}. Scan frequency:{' '}
              {savedSource.scan_frequency}.
            </Typography>
          )}
        </div>
      </Stack>
    </SectionPanel>
  );
}
