import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignArrivals,
  buildMonthlyReport,
  buildOwnerBoard,
  findAbsentees,
  findAttendees,
  normalizeId,
  parseDateInput,
  parseMonthInput,
  parseType,
  typeLabel,
  isTreatmentType,
  validUntil,
  checkWorkshopItems,
  failureGroup,
  parseBotStatus,
  proposeWorkshop,
  realCandidates,
  reportSnapshot,
  workshopBotRows,
} from './logic.js';

const patients = [
  { id_number: '012345678', name: 'רונית אברהם', phone: '050' },
  { id_number: '023456789', name: 'מיכל לוי', phone: '052' },
  { id_number: '034567890', name: 'יעל כהן', phone: '054' },
  { id_number: '078901234', name: 'תמר גלישה', phone: '052' },
];

const commitments = [
  { commitment_number: 'C-1001', patient_id: '012345678', type: 'dietitian', valid_from: '2026-09', valid_until: '2026-12', prior_arrivals: 9 },
  { commitment_number: 'C-1002', patient_id: '012345678', type: 'dietitian', valid_from: '2026-11', valid_until: '2027-02', prior_arrivals: 0 },
  { commitment_number: 'C-2001', patient_id: '023456789', type: 'children', valid_from: '2026-10', valid_until: '2027-01', prior_arrivals: 8 },
  { commitment_number: 'C-2002', patient_id: '023456789', type: 'senior', valid_from: '2026-11', valid_until: '2027-02', prior_arrivals: 0 },
  { commitment_number: 'C-3001', patient_id: '034567890', type: 'dietitian', valid_from: '2026-08', valid_until: '2026-10', prior_arrivals: 0 },
  { commitment_number: 'C-3002', patient_id: '034567890', type: 'children', valid_from: '2026-12', valid_until: '2027-03', prior_arrivals: 0 },
  { commitment_number: 'C-7001', patient_id: '078901234', type: 'children', valid_from: '2026-11', valid_until: '2026-11', prior_arrivals: 10 },
];

const arrivals = [
  { id: 1, date: '2026-11-02', patient_id: '012345678', patient_name: 'רונית אברהם' },
  { id: 2, date: '2026-11-09', patient_id: '012345678', patient_name: 'רונית אברהם' },
  { id: 3, date: '2026-11-16', patient_id: '012345678', patient_name: 'רונית אברהם' },
  { id: 4, date: '2026-11-03', patient_id: '023456789', patient_name: 'מיכל לוי' },
  { id: 5, date: '2026-11-10', patient_id: '023456789', patient_name: 'מיכל לוי' },
  { id: 6, date: '2026-11-17', patient_id: '023456789', patient_name: 'מיכל לוי' },
  { id: 7, date: '2026-10-08', patient_id: '034567890', patient_name: 'יעל כהן' },
  { id: 8, date: '2026-11-05', patient_id: '034567890', patient_name: 'יעל כהן' },
  { id: 9, date: '2026-12-03', patient_id: '034567890', patient_name: 'יעל כהן' },
  { id: 10, date: '2026-11-06', patient_id: null, patient_name: 'ענת לא ברשימה' },
  { id: 11, date: '2026-11-12', patient_id: '078901234', patient_name: 'תמר גלישה' },
  { id: 12, date: '2026-11-01', patient_id: '012345678', patient_name: 'רונית אברהם' },
];

function byId(result, id) {
  return result.arrivals.find((arrival) => arrival.id === id);
}

function commitment(result, number) {
  return result.commitments.find((item) => item.commitment_number === number);
}

test('an arrival uses the oldest valid commitment until it reaches 10, then moves to the next', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.deepEqual(
    [byId(result, 12), byId(result, 1), byId(result, 2), byId(result, 3)].map((item) => [item.commitment_number, item.visit_number, item.status]),
    [
      ['C-1001', 10, 'last'],
      ['C-1002', 1, 'ok'],
      ['C-1002', 2, 'ok'],
      ['C-1002', 3, 'ok'],
    ],
  );
  assert.equal(byId(result, 1).commitment_month, commitment(result, 'C-1002').commitment_month);
  assert.equal(byId(result, 10).commitment_month, '');
  assert.equal(commitment(result, 'C-1001').valid_until, '2026-11');
  assert.equal(commitment(result, 'C-1001').used, 10);
  assert.equal(commitment(result, 'C-1001').commitment_status, 'full');
  assert.equal(commitment(result, 'C-1002').used, 3);
});

test('a later inserted row does not jump ahead of an earlier date', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 12).date, '2026-11-01');
  assert.equal(byId(result, 12).commitment_number, 'C-1001');
  assert.equal(byId(result, 1).commitment_number, 'C-1002');
  assert.equal(byId(result, 1).visit_number, 1);
});

test('when two commitments overlap, the older one is used first and the type follows the commitment', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 4).commitment_number, 'C-2001');
  assert.equal(byId(result, 4).treatment_label, 'ילדים');
  assert.equal(byId(result, 5).commitment_number, 'C-2001');
  assert.equal(byId(result, 5).status, 'last');
  assert.equal(byId(result, 6).commitment_number, 'C-2002');
  assert.equal(byId(result, 6).treatment_label, 'גיל שלישי');
  assert.equal(byId(result, 6).visit_number, 1);
});

test('several valid commitments share the visits instead of overflowing one of them', () => {
  const id = '057926701';
  const people = [{ id_number: id, name: 'זהבה גולד', phone: '' }];
  const list = [
    { studio_id: 'beta', commitment_number: '130052075', patient_id: id, type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 },
    { studio_id: 'beta', commitment_number: '129886459', patient_id: id, type: 'dietitian', commitment_month: '2026-10', prior_arrivals: 0 },
    { studio_id: 'beta', commitment_number: '130051688', patient_id: id, type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 },
  ];
  const visits = Array.from({ length: 16 }, (_, index) => ({
    id: index + 1,
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
    patient_id: id,
    patient_name: '',
  }));
  const result = assignArrivals(people, list, visits);
  const numbers = result.arrivals.map((item) => item.commitment_number);
  assert.deepEqual(numbers.slice(0, 10), Array(10).fill('129886459'));
  assert.deepEqual(numbers.slice(10), Array(6).fill('130051688'));
  assert.equal(result.arrivals.some((item) => item.status === 'overflow'), false);
  assert.equal(result.arrivals[9].status, 'last');
  assert.equal(result.arrivals[10].visit_number, 1);
  assert.deepEqual(
    result.commitments.map((item) => [item.commitment_number, item.used]),
    [['130052075', 0], ['129886459', 10], ['130051688', 6]],
  );
});

test('a tie on opening month goes to the lower commitment number, compared as numbers', () => {
  const list = [
    { commitment_number: '100', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 },
    { commitment_number: '99', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 },
  ];
  const result = assignArrivals(patients, list, [{ id: 1, date: '2026-11-02', patient_id: '012345678', patient_name: '' }]);
  assert.equal(result.arrivals[0].commitment_number, '99');
});

test('prior arrivals count toward the 10 when choosing the commitment', () => {
  const list = [
    { commitment_number: 'A', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-10', prior_arrivals: 10 },
    { commitment_number: 'B', patient_id: '012345678', type: 'children', commitment_month: '2026-11', prior_arrivals: 0 },
  ];
  const result = assignArrivals(patients, list, [{ id: 1, date: '2026-11-02', patient_id: '012345678', patient_name: '' }]);
  assert.equal(result.arrivals[0].commitment_number, 'B');
  assert.equal(result.arrivals[0].status, 'ok');
  assert.equal(result.commitments[0].commitment_status, 'full');
});

test('adding, removing or moving an old arrival re-assigns the later ones', () => {
  const list = [
    { commitment_number: 'A', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-10', prior_arrivals: 9 },
    { commitment_number: 'B', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 },
  ];
  const late = { id: 1, date: '2026-11-20', patient_id: '012345678', patient_name: '' };
  assert.equal(assignArrivals(patients, list, [late]).arrivals[0].commitment_number, 'A');
  const early = { id: 2, date: '2026-11-03', patient_id: '012345678', patient_name: '' };
  const withEarly = assignArrivals(patients, list, [late, early]);
  assert.equal(withEarly.arrivals[1].commitment_number, 'A');
  assert.equal(withEarly.arrivals[0].commitment_number, 'B');
  const moved = assignArrivals(patients, list, [late, { ...early, date: '2026-11-25' }]);
  assert.equal(moved.arrivals[0].commitment_number, 'A');
  assert.equal(moved.arrivals[1].commitment_number, 'B');
});

test('a date outside every commitment stays unassigned without marking other months as overflow', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 8).status, 'no_commitment');
  assert.equal(byId(result, 7).commitment_number, 'C-3001');
  assert.equal(byId(result, 9).commitment_number, 'C-3002');
  assert.equal(commitment(result, 'C-3001').commitment_status, 'active');
  assert.equal(commitment(result, 'C-3002').commitment_status, 'active');
});

test('an unknown name is flagged even if a date would otherwise match', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 10).status, 'unknown_name');
  assert.equal(byId(result, 10).commitment_number, '');
});

test('when every valid commitment is full, the visit is overflow on the newest one', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 11).commitment_number, 'C-7001');
  assert.equal(byId(result, 11).visit_number, 11);
  assert.equal(byId(result, 11).status, 'overflow');
  assert.equal(commitment(result, 'C-7001').commitment_status, 'overflow');
  assert.equal(commitment(result, 'C-7001').used, 11);
  assert.equal(commitment(result, 'C-7001').remaining, 0);
  const both = [
    { commitment_number: 'A', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-10', prior_arrivals: 10 },
    { commitment_number: 'B', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 10 },
  ];
  const full = assignArrivals(patients, both, [{ id: 1, date: '2026-11-02', patient_id: '012345678', patient_name: '' }]);
  assert.equal(full.arrivals[0].commitment_number, 'B');
  assert.equal(full.arrivals[0].status, 'overflow');
});

test('the third month is used when no newer commitment exists', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  assert.equal(byId(result, 7).commitment_number, 'C-3001');
  assert.equal(commitment(result, 'C-3001').valid_until, '2026-10');
  assert.equal(byId(result, 8).status, 'no_commitment');
  assert.equal(byId(result, 9).commitment_number, 'C-3002');
});

test('same-day arrivals keep insertion order when a commitment fills up', () => {
  const sameDay = [
    { id: 2, date: '2026-11-02', patient_id: '012345678', patient_name: 'רונית' },
    { id: 1, date: '2026-11-02', patient_id: '012345678', patient_name: 'רונית' },
  ];
  const onlyFirst = commitments.filter((item) => item.commitment_number === 'C-1001' || item.commitment_number === 'C-1002');
  const result = assignArrivals(patients, onlyFirst, sameDay);
  assert.equal(byId(result, 1).commitment_number, 'C-1001');
  assert.equal(byId(result, 1).visit_number, 10);
  assert.equal(byId(result, 2).commitment_number, 'C-1002');
  assert.equal(byId(result, 2).visit_number, 1);
});

test('monthly report packs that month\'s dates from Date1', () => {
  const result = assignArrivals(patients, commitments, arrivals);
  const report = buildMonthlyReport(result.arrivals, '2026-11');
  const first = report.find((row) => row.commitment_number === 'C-1001');
  const second = report.find((row) => row.commitment_number === 'C-1002');
  assert.deepEqual(first.dates.slice(0, 2), ['2026-11-01', '']);
  assert.equal(second.name, 'רונית אברהם');
  assert.deepEqual(second.dates.slice(0, 4), ['2026-11-02', '2026-11-09', '2026-11-16', '']);
});

test('absentees are commitments opened in the month with no arrival in the date range', () => {
  const rows = findAbsentees(patients, commitments, arrivals, '2026-11', '2026-11-21', '2026-11-30');
  const names = rows.map((row) => row.name);
  assert.ok(names.includes('רונית אברהם'));
  assert.equal(names.includes('יעל כהן'), false);
  const early = findAbsentees(patients, commitments, arrivals, '2026-11', '2026-11-01', '2026-11-10');
  assert.equal(early.some((row) => row.name === 'רונית אברהם'), false);
});

test('attendees are the rest of that month\'s commitments: at least one arrival in the range', () => {
  const range = ['2026-11', '2026-11-10', '2026-11-16'];
  const came = findAttendees(patients, commitments, arrivals, ...range);
  const absent = findAbsentees(patients, commitments, arrivals, ...range);
  assert.deepEqual(
    came.map((row) => [row.commitment_number, row.arrivals_in_range]).sort(),
    [['C-1002', 1], ['C-2002', 1], ['C-7001', 1]],
  );
  assert.deepEqual(absent, []);
  // Both edges of the range count, and every commitment is in exactly one of the lists.
  const late = ['2026-11', '2026-11-17', '2026-11-30'];
  assert.deepEqual(findAttendees(patients, commitments, arrivals, ...late).map((row) => row.commitment_number), ['C-2002']);
  assert.deepEqual(
    findAbsentees(patients, commitments, arrivals, ...late).map((row) => row.commitment_number).sort(),
    ['C-1002', 'C-7001'],
  );
});

test('ids keep leading zeros and short digit strings pad to 9', () => {
  assert.equal(normalizeId('012345678'), '012345678');
  assert.equal(normalizeId('12345678'), '012345678');
  assert.equal(normalizeId('1234567890'), '');
  assert.equal(normalizeId('12a'), '');
});

test('dates and commitment types accept the formats secretaries actually type', () => {
  assert.equal(parseDateInput('02/11/2026'), '2026-11-02');
  assert.equal(parseDateInput('2026-11-02'), '2026-11-02');
  assert.equal(parseDateInput('31/02/2026'), '');
  assert.equal(parseMonthInput('11/2026'), '2026-11');
  assert.equal(parseMonthInput('נובמבר 2026'), '2026-11');
  assert.equal(parseMonthInput('2026-11-02'), '2026-11');
  assert.equal(parseType('גיל שלישי'), 'senior');
  assert.equal(parseType('ילדים'), 'children');
  assert.equal(parseType('אחר'), '');
  assert.equal(typeLabel('children'), 'ילדים');
  assert.equal(typeLabel('DVL0003-מספר התחייבות שגוי'), 'DVL0003-מספר התחייבות שגוי');
  assert.equal(isTreatmentType('senior'), true);
  assert.equal(isTreatmentType('DVL0003-מספר התחייבות שגוי'), false);
});

test('owner board counts the health fund dates and eligibility after five openings in a year', () => {
  const opened = [
    ['C-1', '2026-01'],
    ['C-2', '2026-03'],
    ['C-3', '2026-03'],
    ['C-4', '2026-06'],
    ['C-5', '2026-09'],
    ['C-6', '2025-11'],
  ].map(([commitment_number, commitment_month], index) => ({
    commitment_number,
    commitment_month,
    patient_id: index === 5 ? '023456789' : '012345678',
    patient_name: index === 5 ? 'מיכל לוי' : 'רונית אברהם',
    phone: '050',
    type: 'dietitian',
  }));
  const reports = [
    { commitment_number: 'C-1', id_number: '012345678', person_name: 'רונית אברהם', dates: ['2026-01-04', '2026-01-11'] },
    { commitment_number: '0099', id_number: '034567890', person_name: 'יעל כהן', dates: ['2026-10-02'] },
  ];
  const board = buildOwnerBoard(opened, reports, '2026');
  const ronit = board.registry.find((row) => row.patient_id === '012345678');
  assert.equal(ronit.opened, 5);
  assert.equal(ronit.eligible, 'כן');
  assert.equal(ronit.marks['2026-03'], 2);
  assert.equal(board.registry.some((row) => row.patient_id === '023456789'), false);
  const january = board.groups.find((group) => group.month === '2026-01');
  assert.equal(january.opened[0].reported, 2);
  assert.equal(january.opened[0].in_report, true);
  const october = board.groups.find((group) => group.month === '2026-10');
  assert.equal(october.reportedOnly[0].commitment_number, '0099');
  assert.equal(october.reportedOnly[0].reported, 1);
  assert.equal(board.summary.reported, 1);
  assert.equal(board.summary.eligibility, 1);
  const matched = buildOwnerBoard(
    [{ ...opened[0], commitment_number: '99' }],
    [{ commitment_number: '0099', id_number: '012345678', person_name: 'רונית אברהם', dates: ['2026-01-04', '2026-01-11'] }],
    '2026',
  );
  assert.equal(matched.groups.find((group) => group.month === '2026-01').opened[0].reported, 2);
  assert.equal(matched.summary.reportOnly, 0);
});

test('Studio Beta and Studio Gamma commitments are valid for two months, Studio Alpha for three', () => {
  assert.equal(validUntil('beta', '2026-11'), '2026-12');
  assert.equal(validUntil('alpha', '2026-11'), '2027-01');
  assert.equal(validUntil('gamma', '2026-12'), '2027-01');
  const mixCommitments = [{ studio_id: 'beta', commitment_number: 'M-1', patient_id: '012345678', type: 'dietitian', commitment_month: '2026-11', prior_arrivals: 0 }];
  const mixArrivals = [
    { id: 1, date: '2026-12-20', patient_id: '012345678', patient_name: '' },
    { id: 2, date: '2027-01-05', patient_id: '012345678', patient_name: '' },
  ];
  const result = assignArrivals(patients, mixCommitments, mixArrivals);
  assert.equal(result.commitments[0].valid_until, '2026-12');
  assert.equal(result.arrivals[0].commitment_number, 'M-1');
  assert.equal(result.arrivals[1].status, 'no_commitment');
  assert.equal(result.arrivals[1].last_commitment_month, '2026-11');
  const early = assignArrivals(patients, mixCommitments, [{ id: 3, date: '2026-10-05', patient_id: '012345678', patient_name: '' }]);
  assert.equal(early.arrivals[0].last_commitment_month, '2026-11');
});

// ---- The monthly health-fund report ----
// December 2026 is the report month (M). October is M−2, November M−1.

const DECEMBER = '2026-12';
const REPORT_DAY = '2026-12-28';

function cm(number, opened, used, { type = 'dietitian', patient = `P-${number}`, ...rest } = {}) {
  return { studio_id: 'beta', commitment_number: number, patient_id: patient, patient_name: `שם ${number}`, type, commitment_month: opened, used, ...rest };
}

function ar(id, date, number, { type = 'dietitian', patient = `P-${number}`, opened = '2026-12', ...rest } = {}) {
  return {
    id,
    date,
    patient_id: patient,
    id_number: patient,
    name: `שם ${number}`,
    commitment_number: number,
    commitment_month: opened,
    treatment_type: type,
    status: 'ok',
    reported: false,
    ...rest,
  };
}

// Many real arrivals on December commitments, 10 patients × 9 visits, all dietitian.
function manyRealArrivals(count) {
  const list = [];
  const commitmentList = [];
  for (let index = 0; index < count; index += 1) {
    const number = `R-${String(Math.floor(index / 9)).padStart(3, '0')}`;
    if (index % 9 === 0) commitmentList.push(cm(number, DECEMBER, 9));
    list.push(ar(1000 + index, `2026-12-${String((index % 9) * 3 + 1).padStart(2, '0')}`, number));
  }
  return { arrivals: list, commitments: commitmentList };
}

test('only real arrivals of the workshop type, not reported yet, within the 10, up to the report day', () => {
  const { ready } = realCandidates({
    type: 'dietitian',
    month: '2026-12',
    reportDate: '2026-12-20',
    commitments: [
      { commitment_number: 'A', patient_id: '1', type: 'dietitian', commitment_month: '2026-11' },
      { commitment_number: 'B', patient_id: '2', type: 'children', commitment_month: '2026-11' },
    ],
    arrivals: [
      { id: 1, date: '2026-12-05', treatment_type: 'dietitian', commitment_number: 'A', status: 'ok', reported: false },
      { id: 2, date: '2026-12-06', treatment_type: 'dietitian', commitment_number: 'A', status: 'last', reported: false },
      { id: 3, date: '2026-12-07', treatment_type: 'dietitian', commitment_number: 'A', status: 'overflow', reported: false },
      { id: 4, date: '2026-12-08', treatment_type: 'dietitian', commitment_number: 'A', status: 'ok', reported: true },
      { id: 5, date: '2026-12-25', treatment_type: 'dietitian', commitment_number: 'A', status: 'ok', reported: false },
      { id: 6, date: '2026-12-09', treatment_type: 'children', commitment_number: 'B', status: 'ok', reported: false },
    ],
  });
  assert.deepEqual(ready.map((item) => item.id), [1, 2]);
});

test('arrivals whose commitment expires this month go first, then the rest oldest first', () => {
  const { ready } = realCandidates({
    type: 'dietitian',
    month: '2026-12',
    reportDate: '2026-12-28',
    commitments: [
      { commitment_number: 'OLD', patient_id: '1', type: 'dietitian', commitment_month: '2026-10' },
      { commitment_number: 'NEW', patient_id: '2', type: 'dietitian', commitment_month: '2026-11' },
    ],
    arrivals: [
      { id: 1, date: '2026-11-28', treatment_type: 'dietitian', commitment_number: 'NEW', status: 'ok', reported: false },
      { id: 2, date: '2026-12-05', treatment_type: 'dietitian', commitment_number: 'OLD', status: 'ok', reported: false },
      { id: 3, date: '2026-12-02', treatment_type: 'dietitian', commitment_number: 'NEW', status: 'ok', reported: false },
    ],
  });
  assert.deepEqual(ready.map((item) => item.id), [2, 1, 3]);
  assert.equal(ready[0].expiring, true);
});

test('nothing can be reported on an expired commitment; it is counted as a warning', () => {
  const { ready, expired } = realCandidates({
    type: 'dietitian',
    month: '2026-12',
    reportDate: '2026-12-28',
    commitments: [{ commitment_number: 'GONE', patient_id: '1', type: 'dietitian', commitment_month: '2026-09' }],
    arrivals: [{ id: 1, date: '2026-11-05', treatment_type: 'dietitian', commitment_number: 'GONE', status: 'ok', reported: false }],
  });
  assert.equal(ready.length, 0);
  assert.equal(expired.length, 1);
});

test('a workshop proposal selects real arrivals up to the target and counts across months', () => {
  const cs = [{ commitment_number: 'C1', patient_id: '1', type: 'dietitian', commitment_month: '2026-11', used: 0 }];
  const arrs = Array.from({ length: 120 }, (_, i) => ({
    id: i + 1,
    date: `2026-12-${String((i % 20) + 1).padStart(2, '0')}`,
    id_number: '1',
    name: 'א',
    treatment_type: 'dietitian',
    commitment_number: 'C1',
    commitment_month: '2026-11',
    status: 'ok',
    reported: false,
  }));
  const proposal = proposeWorkshop({
    type: 'dietitian',
    target: 96,
    month: '2026-12',
    reportDate: '2026-12-28',
    arrivals: arrs,
    commitments: cs,
  });
  assert.equal(proposal.counts.real, 96);
  assert.equal(proposal.counts.total, 96);
  assert.equal(proposal.counts.real_left, 24);
  assert.equal(proposal.counts.full, true);

  const partial = proposeWorkshop({
    type: 'dietitian',
    target: 96,
    month: '2026-12',
    reportDate: '2026-12-28',
    workshop: { real: 70 },
    arrivals: arrs,
    commitments: cs,
  });
  assert.equal(partial.counts.real, 26);
  assert.equal(partial.counts.total, 96);
});

test('the snapshot shows, per type, unreported real arrivals and full workshops', () => {
  const cs = [{ commitment_number: 'C1', patient_id: '1', type: 'dietitian', commitment_month: '2026-11', used: 0 }];
  const arrs = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1,
    date: '2026-12-05',
    treatment_type: 'dietitian',
    commitment_number: 'C1',
    status: 'ok',
    reported: false,
  }));
  const snap = reportSnapshot({ month: '2026-12', reportDate: '2026-12-28', arrivals: arrs, commitments: cs, workshopSize: 96 });
  const dietitian = snap.find((row) => row.type === 'dietitian');
  assert.equal(dietitian.unreported, 100);
  assert.equal(dietitian.full_workshops, 1);
  assert.equal(dietitian.left_over, 4);
});

test('approval check rejects duplicate, invalid, or over-capacity arrivals', () => {
  const cs = [{ commitment_number: 'C1', patient_id: '1', type: 'dietitian', commitment_month: '2026-11', used: 0 }];
  const arrs = [
    { id: 1, date: '2026-12-05', treatment_type: 'dietitian', commitment_number: 'C1', status: 'ok', reported: false },
  ];
  assert.deepEqual(
    checkWorkshopItems({ type: 'dietitian', month: '2026-12', reportDate: '2026-12-28', items: { real: [{ arrival_id: 1 }] }, arrivals: arrs, commitments: cs }),
    [],
  );
  const bad = checkWorkshopItems({
    type: 'dietitian',
    month: '2026-12',
    reportDate: '2026-12-28',
    workshop: { real: 100 },
    items: { real: [{ arrival_id: 1 }, { arrival_id: 1 }, { arrival_id: 999 }] },
    arrivals: arrs,
    commitments: cs,
  });
  assert.ok(bad.length >= 3);
});

test('bot file rows: one per commitment, dates oldest first in Date1–Date10', () => {
  const rows = workshopBotRows([
    { patient_id: '1', name: 'א', commitment_number: 'C2', date: '2026-12-10' },
    { patient_id: '1', name: 'א', commitment_number: 'C2', date: '2026-12-02' },
    { patient_id: '2', name: 'ב', commitment_number: 'C1', date: '2026-12-01' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].commitment_number, 'C1');
  assert.deepEqual(rows[1].dates.slice(0, 3), ['2026-12-02', '2026-12-10', '']);
});

test('the bot status column is read as done, partly done, failed or not run, and failures are grouped', () => {
  assert.deepEqual(parseBotStatus('בוצע בהצלחה (הוזנו 3 מתוך 3 טיפולים מהאקסל)', 3), { state: 'done', inserted: 3 });
  assert.deepEqual(parseBotStatus('בוצע בהצלחה (הוזנו 2 מתוך 4 טיפולים)', 4), { state: 'done', inserted: 2 });
  assert.deepEqual(parseBotStatus('נכשל - בדיקת התחייבות: התחייבות מבוטלת', 2), { state: 'failed', reason: 'בדיקת התחייבות: התחייבות מבוטלת', group: 'cancelled' });
  assert.deepEqual(parseBotStatus('', 2), { state: 'pending' });
  assert.equal(failureGroup('מטופל לא זכאי לטיפול'), 'not_eligible');
  assert.equal(failureGroup('התחייבות מנוצלת'), 'used');
  assert.equal(failureGroup('פג תוקף ההתחייבות'), 'expired');
});
