import { expect, test } from 'vitest';
import { cancelledEmailText, missingText, proposalLines, selectionSummary } from './proposal';

const proposal = {
  before: { real: 0 },
  real: [
    { arrival_id: 1, name: 'א', patient_id: '1', commitment_number: 'A', date: '2026-12-03' },
    { arrival_id: 2, name: 'ב', patient_id: '2', commitment_number: 'B', date: '2026-12-01' },
  ],
};

test('real arrivals make one list in date order', () => {
  const lines = proposalLines(proposal);
  expect(lines.map((line) => line.date)).toEqual(['2026-12-01', '2026-12-03']);
  expect(lines.map((line) => line.kind)).toEqual(['real', 'real']);
});

test('dropping every row is flagged', () => {
  const lines = proposalLines(proposal);
  const fine = selectionSummary(proposal, lines, new Set());
  expect(fine.problems).toEqual([]);
  expect(fine.items.real).toEqual([{ arrival_id: 2 }, { arrival_id: 1 }]);
  const empty = selectionSummary(proposal, lines, new Set(['r:1', 'r:2']));
  expect(empty.problems).toEqual(['לא נבחרה אף שורה']);
});

test('a workshop from last month counts what it already holds', () => {
  const summary = selectionSummary({ ...proposal, before: { real: 70 } }, proposalLines(proposal), new Set());
  expect(summary.total).toBe(72);
  expect(missingText(70)).toBe('כבר 70, חסרים 20–30');
  expect(missingText(95)).toBe('כבר 95. אפשר להוסיף עד 5');
});

test('cancelled commitments become one email text', () => {
  expect(cancelledEmailText([{ name: 'דנה', id_number: '012345678', commitment_number: '44' }])).toContain('דנה · ת.ז 012345678 · התחייבות 44');
});
