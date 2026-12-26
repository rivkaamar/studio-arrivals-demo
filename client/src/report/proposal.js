// The proposal on the "דיווח סדנה" screen as one list of real arrivals,
// each line one date, in date order. The manager can leave lines out before approving.

export const TYPE_LABELS = { dietitian: 'דיאטנית', children: 'ילדים', senior: 'גיל שלישי' };
export const FULL_WORKSHOP_MIN = 90;
export const FULL_WORKSHOP_MAX = 100;

export function lineKey(line) {
  return `r:${line.arrival_id}`;
}

export function proposalLines(proposal) {
  if (!proposal) return [];
  return (proposal.real || [])
    .map((item) => ({ ...item, kind: 'real' }))
    .map((line) => ({ ...line, key: lineKey(line) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'he'));
}

// Counts for the lines still chosen, the whole workshop included (what it held before).
export function selectionSummary(proposal, lines, dropped) {
  const before = proposal?.before || { real: 0 };
  const kept = lines.filter((line) => !dropped.has(line.key));
  const real = kept.length;
  const workshopReal = (Number(before.real) || 0) + real;
  const total = workshopReal;
  const problems = [];
  if (total > FULL_WORKSHOP_MAX) problems.push(`יותר מ-${FULL_WORKSHOP_MAX} טיפולים בסדנה`);
  if (!kept.length) problems.push('לא נבחרה אף שורה');
  return {
    real,
    workshopReal,
    total,
    full: total >= FULL_WORKSHOP_MIN,
    problems,
    items: {
      real: kept.map((line) => ({ arrival_id: line.arrival_id })),
    },
  };
}

// "כבר 70, חסרים 20–30": what a workshop that started last month still needs.
export function missingText(total) {
  if (total >= FULL_WORKSHOP_MAX) return `כבר ${total}. הסדנה מלאה`;
  const low = Math.max(0, FULL_WORKSHOP_MIN - total);
  const high = FULL_WORKSHOP_MAX - total;
  return low === 0 ? `כבר ${total}. אפשר להוסיף עד ${high}` : `כבר ${total}, חסרים ${low}–${high}`;
}

// One text for an email to the health fund with every cancelled commitment.
export function cancelledEmailText(rows) {
  const lines = rows.map((row) => `${row.name} · ת.ז ${row.id_number} · התחייבות ${row.commitment_number}`);
  return ['שלום,', 'ההתחייבויות הבאות מופיעות באתר כמבוטלות. נבקש התחייבויות חדשות:', '', ...lines].join('\n');
}
