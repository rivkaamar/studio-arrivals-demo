// Column filters like Google Sheets: each column can keep only some of its values.
// filters is { [columnKey]: string[] } of the raw cell texts that stay visible.
// A missing key means that column is not filtered.

export const BLANK_LABEL = '(ריקים)';

export function cellText(column, row) {
  if (!column || !row) return '';
  return String(column.getValue(row) ?? '');
}

export function valueLabel(text) {
  return text === '' ? BLANK_LABEL : text;
}

export function sortValues(values) {
  return [...values].sort((left, right) => {
    if (left === '' && right === '') return 0;
    if (left === '') return 1;
    if (right === '') return -1;
    return String(left).localeCompare(String(right), 'he', { numeric: true });
  });
}

export function uniqueColumnValues(rows, column) {
  const values = new Set();
  for (const row of rows) values.add(cellText(column, row));
  return sortValues(values);
}

export function rowPassesFilters(row, columns, filters, exceptKey) {
  if (!filters) return true;
  for (const column of columns) {
    if (exceptKey && column.key === exceptKey) continue;
    const allowed = filters[column.key];
    if (!allowed) continue;
    if (!allowed.includes(cellText(column, row))) return false;
  }
  return true;
}

export function rowsForColumnValues(rows, columns, filters, columnKey) {
  return rows.filter((row) => rowPassesFilters(row, columns, filters, columnKey));
}

export function activeColumnFilterCount(filters) {
  return Object.keys(filters || {}).length;
}

export function applyColumnFilters(rows, columns, filters) {
  if (!activeColumnFilterCount(filters)) return rows;
  return rows.filter((row) => rowPassesFilters(row, columns, filters));
}
