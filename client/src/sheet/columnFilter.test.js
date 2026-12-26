import { describe, expect, test } from 'vitest';
import {
  applyColumnFilters,
  rowPassesFilters,
  uniqueColumnValues,
  valueLabel,
} from './columnFilter';

const columns = [
  { key: 'name', getValue: (row) => row?.name || '' },
  { key: 'status', getValue: (row) => row?.status || '' },
];

const rows = [
  { name: 'רונית אברהם', status: 'תקין' },
  { name: 'יעל כהן', status: 'תקין' },
  { name: 'רונית אברהם', status: 'גלישה' },
  { name: '', status: '' },
];

describe('column filters', () => {
  test('lists unique values, with blanks last', () => {
    expect(uniqueColumnValues(rows, columns[0])).toEqual(['יעל כהן', 'רונית אברהם', '']);
    expect(valueLabel('')).toBe('(ריקים)');
  });

  test('keeps a row only when every filtered column matches', () => {
    const filters = { name: ['רונית אברהם'], status: ['תקין'] };
    expect(rows.filter((row) => rowPassesFilters(row, columns, filters)).map((row) => row.status))
      .toEqual(['תקין']);
    expect(applyColumnFilters(rows, columns, { name: ['יעל כהן'] })).toEqual([rows[1]]);
  });
});
