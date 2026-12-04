import test from 'node:test';
import assert from 'node:assert/strict';
import { updateSchedule, ScheduleApiError } from '../src/api/schedules.ts';

const row = {
  schedule_id: 16,
  source_link: 'https://www.seattle.gov/city-auditor/reports',
  scan_frequency: 'DAILY',
  scan_status: 'ACTIVE',
  last_run_at: '2026-12-01T12:00:00',
  last_run_status: 'SUCCESS',
  last_error: null,
  last_error_code: null,
  is_running: false,
  run_started_at: null,
  run_total: null,
  run_downloaded: 0,
  run_processed: 0,
  next_run_at: '2026-12-02T12:00:00',
  created_at: '2026-11-01T09:00:00',
  created_by: 1,
  created_by_username: 'ferguszo',
  report_count: 0,
};

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('PATCHes only the frequency and returns the updated row', async () => {
  const updated = await updateSchedule(16, 'DAILY', {
    fetcher: async (path, init) => {
      assert.equal(path, '/api/schedules/16');
      assert.equal(init.method, 'PATCH');
      assert.equal(init.credentials, 'same-origin');
      assert.equal(init.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(init.body), { scan_frequency: 'DAILY' });
      return json({ data: [row] });
    },
  });

  assert.equal(updated.schedule_id, 16);
  assert.equal(updated.scan_frequency, 'DAILY');
});

test('a 403 explains that only an admin can change a schedule', async () => {
  await assert.rejects(
    updateSchedule(16, 'DAILY', {
      fetcher: async () =>
        json({ error: { code: 'FORBIDDEN', message: 'Administrator access is required.' } }, 403),
    }),
    (error) =>
      error instanceof ScheduleApiError &&
      error.status === 403 &&
      /administrator/i.test(error.message),
  );
});

test('a 404 says the schedule no longer exists', async () => {
  await assert.rejects(
    updateSchedule(999, 'DAILY', {
      fetcher: async () => json({}, 404),
    }),
    (error) =>
      error instanceof ScheduleApiError &&
      error.status === 404 &&
      /no longer exists/i.test(error.message),
  );
});

test('the server validation message is surfaced verbatim', async () => {
  await assert.rejects(
    updateSchedule(16, 'DAILY', {
      fetcher: async () =>
        json(
          { error: { code: 'INVALID_FREQUENCY', message: 'Frequency must be HOURLY, DAILY, WEEKLY, or MONTHLY.' } },
          400,
        ),
    }),
    (error) =>
      error instanceof ScheduleApiError &&
      error.code === 'INVALID_FREQUENCY' &&
      /HOURLY/.test(error.message),
  );
});

test('an unexpected payload is rejected rather than returned', async () => {
  await assert.rejects(
    updateSchedule(16, 'DAILY', {
      fetcher: async () => json({ data: [] }),
    }),
    (error) =>
      error instanceof ScheduleApiError && error.code === 'UNEXPECTED_RESPONSE',
  );
});

test('an invalid id never reaches the network', async () => {
  let called = false;
  await assert.rejects(
    updateSchedule(0, 'DAILY', {
      fetcher: async () => {
        called = true;
        return json({ data: [row] });
      },
    }),
    (error) => error instanceof ScheduleApiError && error.code === 'INVALID_SCHEDULE',
  );
  assert.equal(called, false);
});
