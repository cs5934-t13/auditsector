import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchTagTrends, TagTrendsApiError } from '../src/api/tagTrends.ts';
import { trendRange } from '../src/utils/activityRange.ts';

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const body = {
  data: [
    { period: '2026-01', label: 'Jan', total: 4, counts: { Inventory: 3 } },
    { period: '2026-02', label: 'Feb', total: 2, counts: {} },
  ],
  tags: ['Inventory', 'Fixed Assets'],
  totals: { Inventory: 3, 'Fixed Assets': 0 },
  available: 2,
};

test('densifies sparse counts so every series has a value per bucket', async () => {
  const trend = await fetchTagTrends({}, { fetcher: async () => json(body) });

  assert.deepEqual(trend.tags, ['Inventory', 'Fixed Assets']);
  assert.equal(trend.available, 2);
  assert.deepEqual(trend.points[0].counts, { Inventory: 3, 'Fixed Assets': 0 });
  // February was `{}` on the wire; both series must still be present as 0.
  assert.deepEqual(trend.points[1].counts, { Inventory: 0, 'Fixed Assets': 0 });
});

test('sends the requested interval and limit, and no dates by default', async () => {
  await fetchTagTrends(
    { interval: 'WEEK', limit: 5 },
    {
      fetcher: async (path, init) => {
        assert.equal(path, '/api/tags/over-time?interval=WEEK&limit=5');
        assert.equal(init.method, 'GET');
        assert.equal(init.credentials, 'same-origin');
        assert.equal(init.headers.Accept, 'application/json');
        return json(body);
      },
    },
  );
});

test('sends explicit dates when provided', async () => {
  await fetchTagTrends(
    { startDate: '2026-01-01', endDate: '2026-03-31', interval: 'MONTH' },
    {
      fetcher: async (path) => {
        assert.equal(
          path,
          '/api/tags/over-time?start_date=2026-01-01&end_date=2026-03-31&interval=MONTH',
        );
        return json(body);
      },
    },
  );
});

test('an empty trend is valid', async () => {
  const trend = await fetchTagTrends(
    {},
    {
      fetcher: async () =>
        json({
          data: [{ period: '2026-01', label: 'Jan', total: 0, counts: {} }],
          tags: [],
          totals: {},
          available: 0,
        }),
    },
  );
  assert.deepEqual(trend.tags, []);
  assert.equal(trend.available, 0);
  assert.deepEqual(trend.points[0].counts, {});
});

test('rejects counts for a tag that is not in the ranking', async () => {
  await assert.rejects(
    fetchTagTrends(
      {},
      {
        fetcher: async () =>
          json({
            data: [{ period: '2026-01', label: 'Jan', total: 1, counts: { Stray: 1 } }],
            tags: ['Inventory'],
            totals: { Inventory: 0 },
            available: 1,
          }),
      },
    ),
    (error) => error instanceof TagTrendsApiError && error.code === 'UNEXPECTED_RESPONSE',
  );
});

test('accepts a truncated series where available exceeds the returned tags', async () => {
  const trend = await fetchTagTrends(
    {},
    { fetcher: async () => json({ ...body, available: 14 }) },
  );
  assert.equal(trend.tags.length, 2);
  assert.equal(trend.available, 14);
});

test('rejects available smaller than the returned series', async () => {
  await assert.rejects(
    fetchTagTrends(
      {},
      { fetcher: async () => json({ ...body, available: 1 }) },
    ),
    TagTrendsApiError,
  );
});

test('rejects totals that do not describe the returned series', async () => {
  await assert.rejects(
    fetchTagTrends(
      {},
      { fetcher: async () => json({ ...body, totals: { Inventory: 3 } }) },
    ),
    TagTrendsApiError,
  );
});

test('rejects buckets that are not strictly ascending', async () => {
  await assert.rejects(
    fetchTagTrends(
      {},
      {
        fetcher: async () =>
          json({
            ...body,
            data: [
              { period: '2026-02', label: 'Feb', total: 0, counts: {} },
              { period: '2026-01', label: 'Jan', total: 0, counts: {} },
            ],
          }),
      },
    ),
    TagTrendsApiError,
  );
});

test('surfaces the server error message and code', async () => {
  await assert.rejects(
    fetchTagTrends(
      {},
      {
        fetcher: async () =>
          json({ error: { code: 'INVALID_DATE_RANGE', message: 'bad range' } }, 400),
      },
    ),
    (error) =>
      error instanceof TagTrendsApiError &&
      error.status === 400 &&
      error.code === 'INVALID_DATE_RANGE' &&
      error.message === 'bad range',
  );
});

test('a 401 asks the reader to sign in', async () => {
  await assert.rejects(
    fetchTagTrends({}, { fetcher: async () => json({}, 401) }),
    (error) => error instanceof TagTrendsApiError && /sign in/i.test(error.message),
  );
});

// --- Range windows ---------------------------------------------------------

const TODAY = new Date(Date.UTC(2026, 11, 4)); // 2026-12-04, a Friday

test('monthly range is twelve months ending today', () => {
  assert.deepEqual(trendRange('MONTH', TODAY), {
    startDate: '2026-01-01',
    endDate: '2026-12-04',
  });
});

test('weekly range starts on the Monday eleven weeks back', () => {
  const { startDate, endDate } = trendRange('WEEK', TODAY);
  assert.equal(endDate, '2026-12-04');
  // 2026-12-04 is a Friday; that week's Monday is 2026-11-30. Eleven weeks
  // earlier is 2026-09-14, giving exactly 12 weekly buckets.
  assert.equal(startDate, '2026-09-14');
});

test('yearly range covers ten calendar years', () => {
  assert.deepEqual(trendRange('YEAR', TODAY), {
    startDate: '2017-01-01',
    endDate: '2026-12-04',
  });
});

test('a Sunday week window still counts that week as complete', () => {
  const sunday = new Date(Date.UTC(2026, 11, 6)); // 2026-12-06
  const { startDate } = trendRange('WEEK', sunday);
  // Monday of that week is 2026-11-30; eleven weeks earlier is 2026-09-14.
  assert.equal(startDate, '2026-09-14');
});

// --- Shared helper: DAY support added for the published chart --------------

test('daily range covers two weeks ending today', () => {
  assert.deepEqual(trendRange('DAY', TODAY), {
    startDate: '2026-11-21',
    endDate: '2026-12-04',
  });
});
