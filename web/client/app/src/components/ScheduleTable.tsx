import { useCallback, useEffect, useState } from 'react';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import LinearProgress from '@mui/material/LinearProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import type { SxProps, Theme } from '@mui/material/styles';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  deleteSchedule,
  fetchSchedules,
  ScheduleApiError,
  updateSchedule,
  type Schedule,
} from '../api/schedules';
import { useAuth } from '../auth/AuthContext';
import {
  SCAN_STATUS_META,
  formatScheduleTime,
  lastRunLabel,
  runProgressLabel,
  runProgressPercent,
} from '../content/schedules';
import {
  SCAN_FREQUENCIES,
  scanFrequencyOption,
  type ScanFrequency,
} from '../content/frequencies';
import ScanFrequencySelect from './ScanFrequencySelect';
import SectionPanel from './SectionPanel';

type LoadResult =
  | { data: Schedule[]; error?: never }
  | { error: ScheduleApiError; data?: never };

/**
 * One schedule's status.
 *
 * Driven entirely by `scan_status`, which the worker sets from what actually
 * happened. The client does not evaluate the URL against a list of supported
 * sources; `POST /sources` already refused unsupported ones, so an entry here
 * means the worker observed a problem worth explaining.
 */
function StatusChip({ schedule }: { schedule: Schedule }) {
  const meta = SCAN_STATUS_META[schedule.scan_status];

  return (
    <Chip
      label={meta.label}
      size="small"
      sx={{
        color: meta.color,
        borderColor: meta.color,
        bgcolor: 'transparent',
        fontWeight: 600,
      }}
      variant="outlined"
    />
  );
}

/** `source_link`, shortened for the table but readable as a whole link. */
function SourceLink({ href }: { href: string }) {
  let host = href;
  try {
    host = new URL(href).host;
  } catch {
    // A malformed URL renders as-is; the row is still meaningful with the status.
  }

  return (
    <Stack spacing={0.25} sx={{ minWidth: 0 }}>
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        sx={{ fontWeight: 600, wordBreak: 'break-word' }}
      >
        {host}
      </Link>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ wordBreak: 'break-all' }}
      >
        {href}
      </Typography>
    </Stack>
  );
}

interface ConfirmState {
  schedule: Schedule;
  submitting: boolean;
  error: string | null;
}

/** Which row is being edited, and the value currently chosen in its select. */
interface EditState {
  scheduleId: number;
  frequency: ScanFrequency;
  submitting: boolean;
  error: string | null;
}

/**
 * The four editable frequencies, or `WEEKLY` when the stored value is not one.
 *
 * `scan_frequency` is an ENUM that includes `ARCHIVE`; a parked row cannot be
 * mapped onto the select, and opening the editor on it should start from a
 * usable value rather than crash.
 */
function editableFrequency(value: string): ScanFrequency {
  return SCAN_FREQUENCIES.some((option) => option.value === value)
    ? (value as ScanFrequency)
    : 'WEEKLY';
}

/**
 * Scan schedules: what the worker is watching, its last result, and next run.
 *
 * Delete is offered only to administrators, matching `DELETE /schedules/<id>`.
 * The server refuses to delete a schedule that still has reports (the audit
 * table is `ON DELETE RESTRICT`), so that case is explained in the dialog rather
 * than failing after the fact.
 */
export default function ScheduleTable({ sx }: { sx?: SxProps<Theme> }) {
  const { isAdmin, isAuthenticated, isChecking } = useAuth();
  const [result, setResult] = useState<LoadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return undefined;

    const controller = new AbortController();
    let ignore = false;
    setResult(null);

    fetchSchedules({ signal: controller.signal })
      .then((data) => {
        if (!ignore) setResult({ data });
      })
      .catch((failure: unknown) => {
        if (ignore || controller.signal.aborted) return;
        setResult({
          error:
            failure instanceof ScheduleApiError
              ? failure
              : new ScheduleApiError('Unable to load schedules. Please try again.'),
        });
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [attempt, isAuthenticated]);

  const reload = useCallback(() => {
    setConfirm(null);
    setAttempt((value) => value + 1);
  }, []);

  // Poll only while something is actually scanning. A 15s tick keeps a long
  // crawl feeling live without hammering the API when nothing is happening.
  const anyRunning = (result?.data ?? []).some((row) => row.is_running);
  useEffect(() => {
    if (!anyRunning) return undefined;
    const timer = window.setInterval(() => {
      setAttempt((value) => value + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [anyRunning]);

  const submitDelete = useCallback(async (schedule: Schedule) => {
    setRemoved(null);
    setConfirm({ schedule, submitting: true, error: null });
    try {
      await deleteSchedule(schedule.schedule_id);
      setRemoved(schedule.source_link);
      reload();
    } catch (failure) {
      setConfirm({
        schedule,
        submitting: false,
        error:
          failure instanceof ScheduleApiError
            ? failure.message
            : 'The schedule could not be deleted.',
      });
    }
  }, [reload]);

  const submitFrequency = useCallback(async () => {
    if (!edit) return;
    setNotice(null);
    setEdit({ ...edit, submitting: true, error: null });

    try {
      const updated = await updateSchedule(edit.scheduleId, edit.frequency);
      // Replace the row in place so the new `next_run_at` shows immediately
      // without a full reload (which would also re-fetch every other row).
      setResult((current) =>
        current && current.data
          ? {
              data: current.data.map((row) =>
                row.schedule_id === updated.schedule_id ? updated : row,
              ),
            }
          : current,
      );
      setEdit(null);
      setNotice(
        `Scan frequency updated to ${scanFrequencyOption(
          editableFrequency(updated.scan_frequency),
        ).label.toLowerCase()}.`,
      );
    } catch (failure) {
      setEdit((current) =>
        current
          ? {
              ...current,
              submitting: false,
              error:
                failure instanceof ScheduleApiError
                  ? failure.message
                  : 'The schedule could not be updated.',
            }
          : current,
      );
    }
  }, [edit]);

  const rows = result?.data ?? [];
  const loading = result === null && isAuthenticated;

  if (!isChecking && !isAuthenticated) {
    return null;
  }

  return (
    <SectionPanel
      component="section"
      id="scan-schedules"
      aria-labelledby="scan-schedules-heading"
      aria-busy={loading}
      sx={[{ scrollMarginTop: '96px' }, ...(Array.isArray(sx) ? sx : [sx ? [sx] : []])].flat()}
    >
      <Typography id="scan-schedules-heading" variant="h5" component="h2">
        Scan schedules
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        {loading
          ? 'Loading scheduled sources.'
          : rows.length > 0
            ? 'Each source below is checked on its own schedule. When a run fails, the reason is shown under Last run.'
            : 'No sources are scheduled yet. Add one above to start scanning.'}
      </Typography>

      {removed && (
        <Alert severity="success" onClose={() => setRemoved(null)} sx={{ mb: 2 }}>
          Removed the schedule for {removed}.
        </Alert>
      )}

      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}

      {result?.error ? (
        <Stack spacing={2} alignItems="flex-start">
          <Alert severity="error">{result.error.message}</Alert>
          {result.error.status !== 401 && (
            <Button onClick={reload}>Retry</Button>
          )}
        </Stack>
      ) : loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress aria-label="Loading scan schedules" />
        </Box>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Scan schedules">
            <TableHead>
              <TableRow>
                <TableCell scope="col">Source</TableCell>
                <TableCell scope="col">Frequency</TableCell>
                <TableCell scope="col">Status</TableCell>
                <TableCell scope="col">Last run</TableCell>
                <TableCell scope="col">Next run</TableCell>
                <TableCell scope="col" align="right">
                  Reports
                </TableCell>
                {isAdmin && (
                  <TableCell scope="col" align="right">
                    <Box component="span" sx={{ position: 'absolute', left: -9999 }}>
                      Actions
                    </Box>
                  </TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((schedule) => {
                const name = schedule.source_link;
                return (
                  <TableRow key={schedule.schedule_id} hover>
                    <TableCell sx={{ maxWidth: 380 }}>
                      <SourceLink href={schedule.source_link} />
                    </TableCell>
                    <TableCell>
                      {isAdmin && edit?.scheduleId === schedule.schedule_id ? (
                        <Stack spacing={0.5} sx={{ minWidth: 160 }}>
                          <ScanFrequencySelect
                            id={`schedule-frequency-${schedule.schedule_id}`}
                            value={edit.frequency}
                            onChange={(next) => setEdit({ ...edit, frequency: next })}
                            disabled={edit.submitting}
                          />
                          <Stack direction="row" spacing={1}>
                            <Button
                              size="small"
                              variant="contained"
                              onClick={submitFrequency}
                              disabled={edit.submitting}
                            >
                              {edit.submitting ? 'Saving…' : 'Save'}
                            </Button>
                            <Button
                              size="small"
                              onClick={() => setEdit(null)}
                              disabled={edit.submitting}
                            >
                              Cancel
                            </Button>
                          </Stack>
                          {edit.error && (
                            <Typography variant="caption" color="error.main">
                              {edit.error}
                            </Typography>
                          )}
                        </Stack>
                      ) : (
                        <Stack direction="row" spacing={0.5} alignItems="center">
                          <Typography variant="body2">
                            {schedule.scan_frequency}
                          </Typography>
                          {isAdmin && (
                            <IconButton
                              size="small"
                              aria-label={`Change scan frequency for ${name}`}
                              title="Change scan frequency"
                              onClick={() =>
                                setEdit({
                                  scheduleId: schedule.schedule_id,
                                  frequency: editableFrequency(schedule.scan_frequency),
                                  submitting: false,
                                  error: null,
                                })
                              }
                            >
                              <EditOutlinedIcon fontSize="inherit" />
                            </IconButton>
                          )}
                        </Stack>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusChip schedule={schedule} />
                    </TableCell>
                    <TableCell>
                      <Stack spacing={0.25}>
                        {schedule.is_running ? (
                          <>
                            <Typography variant="body2">
                              {runProgressLabel(schedule)}
                            </Typography>
                            {runProgressPercent(schedule) !== null ? (
                              <LinearProgress
                                variant="determinate"
                                value={runProgressPercent(schedule) ?? 0}
                                aria-label="Scan progress"
                                sx={{ maxWidth: 220, borderRadius: 1, mt: 0.5 }}
                              />
                            ) : (
                              <LinearProgress
                                aria-label="Scan progress"
                                sx={{ maxWidth: 220, borderRadius: 1, mt: 0.5 }}
                              />
                            )}
                            {/* Admins get the raw counters; everyone else the sentence. */}
                            {isAdmin && (
                              <Typography variant="caption" color="text.secondary">
                                started {formatScheduleTime(schedule.run_started_at)} ·{' '}
                                downloaded {schedule.run_downloaded} · processed{' '}
                                {schedule.run_processed}
                                {schedule.run_total !== null &&
                                  ` of ${schedule.run_total}`}
                              </Typography>
                            )}
                          </>
                        ) : (
                          <Typography variant="body2">
                            {lastRunLabel(
                              schedule.last_run_status,
                              schedule.last_run_at !== null,
                            )}
                          </Typography>
                        )}
                        {!schedule.is_running && (
                          <Typography variant="caption" color="text.secondary">
                            {formatScheduleTime(schedule.last_run_at)}
                          </Typography>
                        )}
                        {!schedule.is_running && schedule.last_error && (
                          <Typography
                            variant="caption"
                            color="error.main"
                            sx={{ display: 'block', maxWidth: 320 }}
                          >
                            {schedule.last_error}
                          </Typography>
                        )}
                        {/*
                          Raw worker text is diagnostics, not UI copy: it names
                          interpreter paths and argv. Only administrators get it,
                          and only behind a disclosure so it never competes with
                          the sentence above.
                        */}
                        {!schedule.is_running && isAdmin && schedule.last_error_detail && (
                          <Accordion
                            disableGutters
                            elevation={0}
                            sx={{ bgcolor: 'transparent', '&:before': { display: 'none' } }}
                          >
                            <AccordionSummary
                              expandIcon={<ExpandMoreIcon fontSize="small" />}
                              sx={{
                                minHeight: 0,
                                p: 0,
                                '& .MuiAccordionSummary-content': { my: 0 },
                              }}
                            >
                              <Typography variant="caption" color="text.secondary">
                                Technical details
                              </Typography>
                            </AccordionSummary>
                            <AccordionDetails sx={{ p: 0, pt: 0.5 }}>
                              <Typography
                                component="pre"
                                variant="caption"
                                color="text.secondary"
                                sx={{
                                  m: 0,
                                  maxWidth: 320,
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                  fontFamily: 'monospace',
                                }}
                              >
                                {schedule.last_error_detail}
                              </Typography>
                            </AccordionDetails>
                          </Accordion>
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell>{formatScheduleTime(schedule.next_run_at)}</TableCell>
                    <TableCell align="right">{schedule.report_count}</TableCell>
                    {isAdmin && (
                      <TableCell align="right">
                        <IconButton
                          aria-label={`Delete schedule for ${name}`}
                          size="small"
                          onClick={() =>
                            setConfirm({
                              schedule,
                              submitting: false,
                              error: null,
                            })
                          }
                          disabled={schedule.report_count > 0}
                          title={
                            schedule.report_count > 0
                              ? 'This schedule has reports and cannot be deleted.'
                              : 'Delete this schedule'
                          }
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Dialog
        open={confirm !== null}
        onClose={() => {
          if (!confirm?.submitting) setConfirm(null);
        }}
        aria-labelledby="delete-schedule-title"
      >
        <DialogTitle id="delete-schedule-title">Delete schedule?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: confirm?.error ? 2 : 0 }}>
            This removes the schedule for {confirm?.schedule.source_link}. Reports
            it has already collected are not deleted.
          </DialogContentText>
          {confirm?.error && <Alert severity="error">{confirm.error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} disabled={confirm?.submitting}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={confirm?.submitting}
            onClick={() => confirm && submitDelete(confirm.schedule)}
          >
            {confirm?.submitting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </SectionPanel>
  );
}
