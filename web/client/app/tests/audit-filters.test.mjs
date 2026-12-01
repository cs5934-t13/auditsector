import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFilters,
  filterKey,
  hasFilters,
  isFilterableField,
  FILTERABLE_FIELDS,
} from '../src/api/auditFilters.ts';

/**
 * The server owns the filter whitelist; this module only translates a grid
 * model into the parallel query lists. These cover the translation, including
 * the cases where sending nothing is the correct answer.
 */

const model = (...items) => ({ items });

test('no model adds no parameters', () => {
  const query = new URLSearchParams({ page: '1' });
  appendFilters(query, undefined);
  assert.equal(query.toString(), 'page=1');
});

test('an empty model adds no parameters', () => {
  const query = new URLSearchParams();
  appendFilters(query, model());
  assert.equal(query.toString(), '');
});

test('appends the triplet in field/operator/value order', () => {
  const query = new URLSearchParams();
  appendFilters(query, model({ field: 'title', operator: 'contains', value: 'audit' }));
  assert.equal(
    query.toString(),
    'filter_field=title&filter_operator=contains&filter_value=audit',
  );
});

test('preserves item order, which is how the server pairs the lists', () => {
  const query = new URLSearchParams();
  appendFilters(
    query,
    model(
      { field: 'title', operator: 'contains', value: 'a' },
      { field: 'risk_level', operator: 'is', value: 'HIGH' },
    ),
  );
  assert.deepEqual(query.getAll('filter_field'), ['title', 'risk_level']);
  assert.deepEqual(query.getAll('filter_operator'), ['contains', 'is']);
  assert.deepEqual(query.getAll('filter_value'), ['a', 'HIGH']);
});

test('valueless operators send no filter_value', () => {
  for (const operator of ['isEmpty', 'isNotEmpty']) {
    const query = new URLSearchParams();
    appendFilters(query, model({ field: 'risk_level', operator }));
    assert.equal(query.getAll('filter_value').length, 0, operator);
    assert.deepEqual(query.getAll('filter_operator'), [operator]);
  }
});

test('a valueless operator keeps the lists aligned for later items', () => {
  // If `isEmpty` emitted a value, the next item's value would shift onto it.
  const query = new URLSearchParams();
  appendFilters(
    query,
    model(
      { field: 'risk_level', operator: 'isEmpty' },
      { field: 'title', operator: 'contains', value: 'procurement' },
    ),
  );
  assert.deepEqual(query.getAll('filter_field'), ['risk_level', 'title']);
  assert.deepEqual(query.getAll('filter_value'), ['procurement']);
});

test('drops an item for a column the API cannot filter', () => {
  const query = new URLSearchParams();
  appendFilters(query, model({ field: 'tags', operator: 'contains', value: 'IT' }));
  assert.equal(query.toString(), '');
});

test('drops a cleared item rather than filtering for empty text', () => {
  for (const value of ['', undefined, null]) {
    const query = new URLSearchParams();
    appendFilters(query, model({ field: 'title', operator: 'contains', value }));
    assert.equal(query.toString(), '', String(value));
  }
});

test('drops an item with no operator', () => {
  const query = new URLSearchParams();
  appendFilters(query, model({ field: 'title', value: 'a' }));
  assert.equal(query.toString(), '');
});

test('keeps whitespace-only text, which is a deliberate search', () => {
  const query = new URLSearchParams();
  appendFilters(query, model({ field: 'title', operator: 'contains', value: ' ' }));
  assert.equal(query.getAll('filter_value').length, 1);
});

test('stringifies non-string values from the grid', () => {
  const query = new URLSearchParams();
  appendFilters(query, model({ field: 'audit_date', operator: 'after', value: 42 }));
  assert.equal(query.get('filter_value'), '42');
});

test('encodes values so delimiters survive intact', () => {
  const query = new URLSearchParams();
  appendFilters(
    query,
    model({ field: 'title', operator: 'contains', value: 'a&b=c:d,e' }),
  );
  assert.equal(query.get('filter_value'), 'a&b=c:d,e');
});

test('filterKey distinguishes models and matches identical ones', () => {
  const first = model({ field: 'title', operator: 'contains', value: 'a' });
  assert.equal(filterKey(first), filterKey(structuredClone(first)));
  assert.notEqual(
    filterKey(first),
    filterKey(model({ field: 'title', operator: 'contains', value: 'b' })),
  );
  assert.notEqual(
    filterKey(first),
    filterKey(model({ field: 'risk_level', operator: 'contains', value: 'a' })),
  );
});

test('filterKey is stable for absent models', () => {
  assert.equal(filterKey(undefined), filterKey(model()));
  assert.equal(filterKey(undefined), '[]');
});

test('hasFilters ignores what the server would reject', () => {
  assert.equal(hasFilters(undefined), false);
  assert.equal(hasFilters(model()), false);
  assert.equal(hasFilters(model({ field: 'tags', operator: 'contains', value: 'IT' })), false);
  assert.equal(hasFilters(model({ field: 'title', operator: 'contains', value: '' })), false);
  assert.equal(hasFilters(model({ field: 'title', operator: 'contains', value: 'a' })), true);
  assert.equal(hasFilters(model({ field: 'risk_level', operator: 'isEmpty' })), true);
});

test('the filterable column list matches what the columns offer', () => {
  // Guards against a column being filterable in the UI but rejected by the API.
  assert.deepEqual(
    [...FILTERABLE_FIELDS],
    ['title', 'audit_url', 'risk_level', 'audit_date', 'created_at'],
  );
  assert.equal(isFilterableField('tags'), false);
  assert.equal(isFilterableField('password_hash'), false);
  assert.equal(isFilterableField('audit_url'), true);
  assert.equal(isFilterableField('title'), true);
});
