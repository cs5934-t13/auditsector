import type { GridFilterModel } from '@mui/x-data-grid';

/**
 * Server-side filtering for the audit-report grids.
 *
 * Both list endpoints accept the grid's filter model as repeated
 * `filter_field` / `filter_operator` / `filter_value` query parameters. This
 * module converts a MUI `GridFilterModel` into that query string, and shares
 * the client's notion of what is filterable with the columns that offer
 * controls.
 *
 * The server owns the whitelist; `FILTERABLE` here only decides which grid
 * columns show a filter button, so an unsupported field can never be sent.
 * Keeping the list client-side means the grid does not offer "filter by tags"
 * for a relation the API queries with `EXISTS` rather than a column.
 */

/** Columns the filter endpoints accept. Mirrors `FILTERABLE` on the server. */
export const FILTERABLE_FIELDS = [
  'title',
  'audit_url',
  'risk_level',
  'audit_date',
  'created_at',
] as const;

export type FilterableField = (typeof FILTERABLE_FIELDS)[number];

/**
 * Operators emitted for each column.
 *
 * This is a permissive superset of what the server accepts: the server's
 * whitelist is authoritative, and the columns' own operator lists decide what
 * the UI actually offers. The mapping exists so a model arriving from anywhere
 * is translated consistently rather than ad hoc.
 */
export function isFilterableField(field: string): field is FilterableField {
  return (FILTERABLE_FIELDS as readonly string[]).includes(field);
}

/** Operators that carry no value, so no `filter_value` is appended. */
const VALUELESS_OPERATORS = new Set(['isEmpty', 'isNotEmpty']);

/**
 * Appends the filter model to `query`.
 *
 * Item order is preserved, which the server relies on to pair the three
 * parallel lists. Items with an unfilterable field or no operator are skipped
 * rather than sent, because the server rejects them with a 400 and one bad
 * column must not break an otherwise valid filter.
 *
 * Dates are passed through as the grid holds them (`YYYY-MM-DD`), which the
 * server parses the same way it stores them.
 */
export function appendFilters(
  query: URLSearchParams,
  model: GridFilterModel | undefined,
): void {
  const items = model?.items ?? [];

  for (const item of items) {
    const field = String(item.field);
    if (!isFilterableField(field) || !item.operator) continue;

    // An empty string is how the grid represents "cleared"; sending it would
    // filter for rows whose title is literally empty.
    if (VALUELESS_OPERATORS.has(item.operator)) {
      query.append('filter_field', field);
      query.append('filter_operator', item.operator);
      continue;
    }

    if (item.value === undefined || item.value === null || item.value === '') {
      continue;
    }

    query.append('filter_field', field);
    query.append('filter_operator', item.operator);
    query.append('filter_value', String(item.value));
  }
}

/**
 * Stable string for a filter model, for use in request keys.
 *
 * Two models with the same items in the same order produce the same key, so a
 * refetch only happens when the filter genuinely changed. `JSON.stringify` is
 * enough here: items are flat primitives, and the grid rebuilds them rather
 * than mutating in place.
 */
export function filterKey(model: GridFilterModel | undefined): string {
  const items = model?.items ?? [];
  return JSON.stringify(
    items.map((item) => [item.field, item.operator, item.value ?? null]),
  );
}

/** True when the model would send at least one filter. */
export function hasFilters(model: GridFilterModel | undefined): boolean {
  return (model?.items ?? []).some(
    (item) =>
      isFilterableField(String(item.field)) &&
      Boolean(item.operator) &&
      (VALUELESS_OPERATORS.has(item.operator) ||
        (item.value !== undefined && item.value !== null && item.value !== '')),
  );
}
