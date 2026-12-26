import { DEFAULT_COMMITMENT_MONTHS, studioRules } from './studios.js';

export const TREATMENT_TYPES = {
  dietitian: 'דיאטנית',
  children: 'ילדים',
  senior: 'גיל שלישי',
};

export const ARRIVAL_STATUS = {
  ok: '✔ תקין',
  last: '✔ הגעה אחרונה להתחייבות',
  overflow: '⚠ גלישה מעבר ל-10',
  no_commitment: '⚠ אין התחייבות תקפה בתאריך הזה',
  unknown_name: '⚠ השם לא נמצא ברשימה',
};

export const COMMITMENT_STATUS = {
  active: 'פעילה',
  full: 'מלאה',
  overflow: 'גלישה',
};

export const MONTH_NAMES = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export const ELIGIBILITY_LIMIT = 5;

const TYPE_BY_LABEL = {
  דיאטנית: 'dietitian',
  דיאטן: 'dietitian',
  dietitian: 'dietitian',
  ילדים: 'children',
  children: 'children',
  'גיל שלישי': 'senior',
  senior: 'senior',
};

const HEBREW_MONTHS = {
  ינואר: 1,
  פברואר: 2,
  מרץ: 3,
  אפריל: 4,
  מאי: 5,
  יוני: 6,
  יולי: 7,
  אוגוסט: 8,
  ספטמבר: 9,
  אוקטובר: 10,
  נובמבר: 11,
  דצמבר: 12,
};

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function monthOf(date) {
  return String(date || '').slice(0, 7);
}

export function addMonths(month, count) {
  let [year, monthNumber] = String(month).split('-').map(Number);
  monthNumber += count;
  while (monthNumber > 12) {
    monthNumber -= 12;
    year += 1;
  }
  while (monthNumber < 1) {
    monthNumber += 12;
    year -= 1;
  }
  return `${year}-${pad2(monthNumber)}`;
}

export function openedMonth(commitment) {
  return commitment.commitment_month || commitment.valid_from || '';
}

// How many months a commitment is valid, counting its opening month. Set per studio in studios.js.
export function commitmentMonths(studio) {
  return studioRules(studio)?.commitmentMonths || DEFAULT_COMMITMENT_MONTHS;
}

export function validUntil(studio, start) {
  return start ? addMonths(start, commitmentMonths(studio) - 1) : '';
}

export function commitmentEnd(commitment) {
  return validUntil(commitment.studio_id, openedMonth(commitment));
}

export function normalizeId(value) {
  const raw = String(value ?? '').trim();
  if (!raw || !/^\d+$/.test(raw) || raw.length > 9) return '';
  return raw.padStart(9, '0');
}

export function parseType(value) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  return TYPE_BY_LABEL[text] || TYPE_BY_LABEL[text.toLowerCase()] || '';
}

export function typeLabel(value) {
  const text = String(value ?? '').trim();
  return TREATMENT_TYPES[text] || text;
}

export function isTreatmentType(value) {
  return Boolean(TREATMENT_TYPES[String(value ?? '').trim()]);
}

export function parseDateInput(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  let year;
  let month;
  let day;
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (!match) return '';
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  }
  if (!isRealDate(year, month, day)) return '';
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseMonthInput(value) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  let match = text.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) return '';
    return `${year}-${pad2(month)}`;
  }
  match = text.match(/^(\d{1,2})[./](\d{4})$/);
  if (match) {
    const month = Number(match[1]);
    const year = Number(match[2]);
    if (month < 1 || month > 12) return '';
    return `${year}-${pad2(month)}`;
  }
  match = text.match(/^([א-ת]+)\s+(\d{4})$/);
  if (match && HEBREW_MONTHS[match[1]]) {
    return `${match[2]}-${pad2(HEBREW_MONTHS[match[1]])}`;
  }
  const asDate = parseDateInput(text);
  return asDate ? asDate.slice(0, 7) : '';
}

function isRealDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2200) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function covers(commitment, month) {
  const start = openedMonth(commitment);
  const end = commitmentEnd(commitment);
  return Boolean(start) && start <= month && month <= end;
}

// The newest opening month at or before this month, or else the first one after it,
// so a row with no commitment shows which commitment it missed.
function lastCommitmentMonth(commitments, month) {
  const opened = commitments.map(openedMonth).filter(Boolean).sort();
  const before = opened.filter((start) => start <= month);
  if (before.length) return before[before.length - 1];
  return opened[0] || '';
}

// Commitment numbers compare as numbers when they are numbers: 99 comes before 100.
function compareCommitmentNumbers(a, b) {
  const left = commitmentKey(a);
  const right = commitmentKey(b);
  if (/^\d+$/.test(left) && /^\d+$/.test(right) && left.length !== right.length) {
    return left.length - right.length;
  }
  return left.localeCompare(right, 'en');
}

// Oldest first: by opening month, then by the lower commitment number.
function oldestFirst(a, b) {
  return openedMonth(a).localeCompare(openedMonth(b)) || compareCommitmentNumbers(a.commitment_number, b.commitment_number);
}

// The oldest commitment valid this month that still has room for a visit.
// When every valid commitment is full, the visit is overflow on the newest one.
function pickCommitment(commitments, month, usedOf) {
  const valid = commitments.filter((commitment) => covers(commitment, month)).sort(oldestFirst);
  if (!valid.length) return null;
  return valid.find((commitment) => usedOf(commitment) < 10) || valid[valid.length - 1];
}

/**
 * A commitment is valid from its opening month for the studio's commitmentMonths (studios.js).
 * An arrival uses the oldest such commitment for that id that has fewer than 10 visits
 * (oldest by opening month, then by the lower commitment number), so a full commitment
 * passes the next visit on to the next valid one. It is overflow only when every valid
 * commitment is full. Arrivals are counted in date order, so changing an old one
 * re-assigns everything after it. prior_arrivals counts toward the 10.
 *
 * They count toward its 10 on their own date, after that day's real arrivals, so
 * visits used = prior_arrivals + real arrivals + additions.
 */
export function assignArrivals(patients, commitments, arrivals) {
  const patientById = new Map(patients.map((patient) => [patient.id_number, patient]));
  const commitmentsByPatient = new Map();
  for (const commitment of commitments) {
    const list = commitmentsByPatient.get(commitment.patient_id) || [];
    list.push(commitment);
    commitmentsByPatient.set(commitment.patient_id, list);
  }
  const usage = new Map();
  const usedOf = (commitment) => {
    if (!usage.has(commitment.commitment_number)) {
      usage.set(commitment.commitment_number, Number(commitment.prior_arrivals) || 0);
    }
    return usage.get(commitment.commitment_number);
  };

  const sorted = [...arrivals].sort((a, b) => {
    const byDate = String(a.date).localeCompare(String(b.date));
    if (byDate !== 0) return byDate;
    return Number(a.id) - Number(b.id);
  });

  const enrichedById = new Map();

  for (const arrival of sorted) {
    const patient = arrival.patient_id ? patientById.get(arrival.patient_id) : null;
    const enriched = {
      ...arrival,
      name: patient ? patient.name : arrival.patient_name,
      id_number: patient ? patient.id_number : '',
      treatment_type: '',
      treatment_label: '',
      commitment_number: '',
      commitment_month: '',
      last_commitment_month: '',
      visit_number: null,
      status: 'unknown_name',
      status_label: ARRIVAL_STATUS.unknown_name,
    };

    if (!patient) {
      enrichedById.set(arrival.id, enriched);
      continue;
    }

    const month = monthOf(arrival.date);
    const patientCommitments = commitmentsByPatient.get(patient.id_number) || [];
    enriched.last_commitment_month = lastCommitmentMonth(patientCommitments, month);
    const target = pickCommitment(patientCommitments, month, usedOf);

    if (!target) {
      enriched.status = 'no_commitment';
      enriched.status_label = ARRIVAL_STATUS.no_commitment;
      enrichedById.set(arrival.id, enriched);
      continue;
    }

    const visitNumber = usedOf(target) + 1;
    usage.set(target.commitment_number, visitNumber);
    enriched.treatment_type = target.type;
    enriched.treatment_label = typeLabel(target.type);
    enriched.commitment_number = target.commitment_number;
    enriched.commitment_month = openedMonth(target);
    enriched.visit_number = visitNumber;
    if (visitNumber > 10) enriched.status = 'overflow';
    else if (visitNumber === 10) enriched.status = 'last';
    else enriched.status = 'ok';
    enriched.status_label = ARRIVAL_STATUS[enriched.status];
    enrichedById.set(arrival.id, enriched);
  }


  const commitmentRows = commitments.map((commitment) => {
    const used = usage.has(commitment.commitment_number)
      ? usage.get(commitment.commitment_number)
      : Number(commitment.prior_arrivals) || 0;
    let commitmentStatus = 'active';
    if (used > 10) commitmentStatus = 'overflow';
    else if (used === 10) commitmentStatus = 'full';
    const patient = patientById.get(commitment.patient_id);
    const start = openedMonth(commitment);
    return {
      ...commitment,
      commitment_month: start,
      valid_from: start,
      valid_until: commitmentEnd(commitment),
      patient_name: patient ? patient.name : '',
      type_label: typeLabel(commitment.type),
      used,
      remaining: Math.max(0, 10 - used),
      commitment_status: commitmentStatus,
      status_label: COMMITMENT_STATUS[commitmentStatus],
    };
  });

  return {
    arrivals: arrivals.map((arrival) => enrichedById.get(arrival.id)),
    commitments: commitmentRows,
  };
}

// Commitments opened in the month whose patient never arrived between the two dates.
export function findAbsentees(patients, commitments, arrivals, month, from, to) {
  return openedInMonth(patients, commitments, arrivals, month, from, to).filter((row) => !row.arrivals_in_range);
}

// The other half of the same list: the patient arrived at least once, so she gets a new commitment.
export function findAttendees(patients, commitments, arrivals, month, from, to) {
  return openedInMonth(patients, commitments, arrivals, month, from, to).filter((row) => row.arrivals_in_range);
}

// Women who arrived in the range and have no commitment opened in `month`,
// including those with no commitment at all. They still need one opened.
export function findArrivedWithoutMonthCommitment(patients, commitments, arrivals, month, from, to) {
  const opened = new Set(
    commitments.filter((commitment) => openedMonth(commitment) === month).map((commitment) => commitment.patient_id),
  );
  const arrived = new Map();
  for (const arrival of arrivals) {
    if (!arrival.patient_id) continue;
    if (arrival.date >= from && arrival.date <= to) {
      arrived.set(arrival.patient_id, (arrived.get(arrival.patient_id) || 0) + 1);
    }
  }
  return patients
    .filter((patient) => arrived.get(patient.id_number) && !opened.has(patient.id_number))
    .map((patient) => ({
      name: patient.name,
      id_number: patient.id_number,
      phone: patient.phone || '',
      commitment_number: '',
      type_label: 'בלי התחייבות החודש',
      commitment_month: '',
      used: 0,
      arrivals_in_range: arrived.get(patient.id_number) || 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

function openedInMonth(patients, commitments, arrivals, month, from, to) {
  const arrived = new Map();
  for (const arrival of arrivals) {
    if (!arrival.patient_id) continue;
    if (arrival.date >= from && arrival.date <= to) {
      arrived.set(arrival.patient_id, (arrived.get(arrival.patient_id) || 0) + 1);
    }
  }
  const patientById = new Map(patients.map((patient) => [patient.id_number, patient]));
  const { commitments: stats } = assignArrivals(patients, commitments, arrivals);
  return stats
    .filter((commitment) => openedMonth(commitment) === month)
    .map((commitment) => {
      const patient = patientById.get(commitment.patient_id);
      return {
        name: patient ? patient.name : commitment.patient_name,
        id_number: commitment.patient_id,
        phone: patient ? patient.phone : '',
        commitment_number: commitment.commitment_number,
        type_label: commitment.type_label,
        commitment_month: openedMonth(commitment),
        used: commitment.used,
        arrivals_in_range: arrived.get(commitment.patient_id) || 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'he') || a.commitment_number.localeCompare(b.commitment_number, 'en'));
}

export function buildMonthlyReport(enrichedArrivals, month) {
  const grouped = new Map();
  for (const arrival of enrichedArrivals) {
    if (!arrival.commitment_number || monthOf(arrival.date) !== month) continue;
    if (!grouped.has(arrival.commitment_number)) {
      grouped.set(arrival.commitment_number, {
        id_number: arrival.id_number,
        commitment_number: arrival.commitment_number,
        commitment_month: arrival.commitment_month || '',
        name: arrival.name || arrival.patient_name || '',
        dates: [],
      });
    }
    grouped.get(arrival.commitment_number).dates.push({
      date: arrival.date,
      id: arrival.id,
    });
  }

  return [...grouped.values()]
    .map((row) => {
      row.dates.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
      const dates = Array(10).fill('');
      row.dates.slice(0, 10).forEach((item, index) => {
        dates[index] = item.date;
      });
      return {
        id_number: row.id_number,
        commitment_number: row.commitment_number,
        commitment_month: row.commitment_month,
        name: row.name,
        dates,
      };
    })
    .sort((a, b) => {
      const byDate = (a.dates.find(Boolean) || '').localeCompare(b.dates.find(Boolean) || '');
      if (byDate !== 0) return byDate;
      return a.commitment_number.localeCompare(b.commitment_number, 'en');
    });
}

export function buildMonthList(dates, today = new Date()) {
  const current = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}`;
  const months = new Set([current]);
  for (const date of dates) {
    if (/^\d{4}-\d{2}/.test(date || '')) months.add(String(date).slice(0, 7));
  }
  const list = [...months].sort();
  if (list.length < 2) return list;
  const span = monthSpan(list[0], list[list.length - 1]);
  if (span > 36) return list;
  const filled = [];
  let [year, month] = list[0].split('-').map(Number);
  const end = list[list.length - 1];
  while (`${year}-${pad2(month)}` <= end) {
    filled.push(`${year}-${pad2(month)}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return filled;
}

function monthSpan(start, end) {
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  return (endYear - startYear) * 12 + (endMonth - startMonth);
}

export function monthTitle(month) {
  const [year, number] = String(month || '').split('-').map(Number);
  if (!year || !number || number < 1 || number > 12) return month ? String(month) : 'בלי תאריך';
  return `${MONTH_NAMES[number - 1]} ${year}`;
}

export function commitmentKey(value) {
  const text = String(value ?? '').trim();
  if (/^\d+$/.test(text)) return text.replace(/^0+/, '') || '0';
  return text;
}

export function boardYears(commitments, reports, today = new Date()) {
  const years = new Set([String(today.getFullYear())]);
  for (const item of commitments) {
    if (/^\d{4}/.test(item.commitment_month || '')) years.add(String(item.commitment_month).slice(0, 4));
  }
  for (const report of reports) {
    for (const date of report.dates || []) {
      if (/^\d{4}/.test(date || '')) years.add(String(date).slice(0, 4));
    }
  }
  return [...years].sort();
}

function reportedDates(report) {
  return (report?.dates || []).filter(Boolean).slice().sort();
}

/**
 * Opened commitments come from the client's commitment list.
 * A the health fund report row fulfills a commitment when the commitment numbers match.
 * Each filled Date1–Date10 cell counts as one reported visit.
 * Eligibility is yes once a woman opened 5 commitments in the same calendar year.
 */
export function buildOwnerBoard(commitments, reports, year) {
  const yearText = String(year);
  const reportByKey = new Map();
  for (const report of reports) {
    reportByKey.set(commitmentKey(report.commitment_number), report);
  }
  const knownKeys = new Set(commitments.map((item) => commitmentKey(item.commitment_number)));

  const opened = commitments
    .filter((item) => String(item.commitment_month || '').startsWith(yearText))
    .map((item) => {
      const report = reportByKey.get(commitmentKey(item.commitment_number));
      const dates = reportedDates(report);
      return {
        commitment_number: item.commitment_number,
        patient_id: item.patient_id,
        patient_name: item.patient_name || report?.person_name || '',
        phone: item.phone || '',
        type: item.type || '',
        type_label: typeLabel(item.type),
        commitment_month: item.commitment_month,
        reported: dates.length,
        in_report: Boolean(report),
      };
    })
    .sort((a, b) => (
      a.patient_name.localeCompare(b.patient_name, 'he')
      || String(a.commitment_number).localeCompare(String(b.commitment_number), 'en')
    ));

  const reportedOnly = [];
  for (const report of reports) {
    const key = commitmentKey(report.commitment_number);
    if (knownKeys.has(key)) continue;
    const dates = reportedDates(report);
    const month = dates[0] ? dates[0].slice(0, 7) : '';
    if (month && !month.startsWith(yearText)) continue;
    reportedOnly.push({
      commitment_number: report.commitment_number,
      patient_id: report.id_number || '',
      patient_name: report.person_name || '',
      commitment_month: month,
      reported: dates.length,
      in_report: true,
    });
  }
  reportedOnly.sort((a, b) => (
    a.patient_name.localeCompare(b.patient_name, 'he')
    || String(a.commitment_number).localeCompare(String(b.commitment_number), 'en')
  ));

  const monthSet = new Set([
    ...opened.map((item) => item.commitment_month),
    ...reportedOnly.map((item) => item.commitment_month),
  ]);
  const groups = [...monthSet].sort().map((month) => ({
    month,
    title: monthTitle(month),
    opened: opened.filter((item) => item.commitment_month === month),
    reportedOnly: reportedOnly.filter((item) => item.commitment_month === month),
  }));

  const women = new Map();
  for (const item of opened) {
    const current = women.get(item.patient_id) || {
      patient_id: item.patient_id,
      name: '',
      phone: '',
      opened: 0,
      marks: {},
    };
    if (item.patient_name) current.name = current.name || item.patient_name;
    if (item.phone) current.phone = current.phone || item.phone;
    current.opened += 1;
    current.marks[item.commitment_month] = (current.marks[item.commitment_month] || 0) + 1;
    women.set(item.patient_id, current);
  }

  const registry = [...women.values()]
    .map((woman) => ({
      ...woman,
      eligible: woman.opened >= ELIGIBILITY_LIMIT ? 'כן' : 'לא',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he') || a.patient_id.localeCompare(b.patient_id, 'en'));

  return {
    year: yearText,
    groups,
    registry,
    summary: {
      opened: opened.length,
      reported: opened.filter((item) => item.in_report).length,
      reportedVisits: opened.reduce((sum, item) => sum + item.reported, 0)
        + reportedOnly.reduce((sum, item) => sum + item.reported, 0),
      women: registry.length,
      eligibility: registry.filter((woman) => woman.eligible === 'כן').length,
      reportOnly: reportedOnly.length,
    },
  };
}

// ---- The monthly health-fund report, one workshop at a time ----

// A commitment is valid on the health fund's site for reporting 3 months, counting its opening month,
// even where the studio takes real arrivals on it for only 2 (studios.js).
export const REPORT_MONTHS = 3;
export const FULL_COMMITMENT = 10;
// A workshop of 90–100 is full: the health fund bills it. A smaller one is completed next month.
export const FULL_WORKSHOP_MIN = 90;
export const FULL_WORKSHOP_MAX = 100;

export function reportableUntil(commitment) {
  const start = openedMonth(commitment);
  return start ? addMonths(start, REPORT_MONTHS - 1) : '';
}

export function lastDayOfMonth(month) {
  const [year, number] = String(month).split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}

// The real arrivals a workshop of this type may take, in the order they go in.
// Only arrivals on a commitment of the type, within its 10, not reported yet, up to the report
// day, and on a commitment still valid for reporting this month. Arrivals whose commitment
// expires at the end of this month go first, then the rest oldest first.
export function realCandidates({ type, month, reportDate, arrivals, commitments }) {
  const commitmentByNumber = new Map(commitments.map((item) => [item.commitment_number, item]));
  const ready = [];
  const expired = [];
  for (const arrival of arrivals) {
    if (arrival.reported || !arrival.commitment_number) continue;
    if (arrival.status !== 'ok' && arrival.status !== 'last') continue;
    if (arrival.treatment_type !== type) continue;
    if (String(arrival.date) > String(reportDate)) continue;
    const commitment = commitmentByNumber.get(arrival.commitment_number);
    if (!commitment || commitment.report_block) continue;
    if (reportableUntil(commitment) < month) {
      expired.push(arrival);
      continue;
    }
    ready.push({ ...arrival, expiring: reportableUntil(commitment) === month });
  }
  ready.sort((a, b) => (
    Number(b.expiring) - Number(a.expiring)
    || String(a.date).localeCompare(String(b.date))
    || Number(a.id) - Number(b.id)
  ));
  return { ready, expired };
}

/**
 * The proposal for one workshop: real recorded arrivals up to the target count.
 */
export function proposeWorkshop({
  type,
  target,
  month,
  reportDate,
  workshop = { real: 0 },
  arrivals,
  commitments,
}) {
  const before = { real: Number(workshop.real) || 0 };
  const need = Math.max(0, Number(target) - before.real);
  const { ready, expired } = realCandidates({ type, month, reportDate, arrivals, commitments });
  const realCount = Math.min(ready.length, need);
  const real = ready.slice(0, realCount).map((arrival) => ({
    arrival_id: arrival.id,
    patient_id: arrival.id_number || arrival.patient_id,
    name: arrival.name || arrival.patient_name || '',
    commitment_number: arrival.commitment_number,
    commitment_month: arrival.commitment_month,
    date: arrival.date,
    expiring: arrival.expiring,
  }));
  const total = before.real + real.length;
  return {
    type,
    target: Number(target),
    month,
    report_date: reportDate,
    before,
    real,
    counts: {
      real: real.length,
      total,
      workshop_real: total,
      missing: Math.max(0, Number(target) - total),
      real_left: ready.length - real.length,
      full: total >= FULL_WORKSHOP_MIN,
    },
    warnings: {
      expired: expired.length,
      expiring_left: ready.slice(realCount).filter((arrival) => arrival.expiring).length,
    },
  };
}

/**
 * Before the first workshop of the month, per type: real arrivals not reported yet,
 * and how many full workshops they make.
 */
export function reportSnapshot({ month, reportDate, arrivals, commitments, workshopSize = 96 }) {
  return Object.keys(TREATMENT_TYPES).map((type) => {
    const { ready, expired } = realCandidates({ type, month, reportDate, arrivals, commitments });
    const reportable = ready.length;
    const workshops = Math.floor(reportable / workshopSize);
    return {
      type,
      type_label: TREATMENT_TYPES[type],
      unreported: ready.length,
      expiring: ready.filter((arrival) => arrival.expiring).length,
      expired: expired.length,
      reportable,
      workshop_size: workshopSize,
      full_workshops: workshops,
      left_over: reportable - workshops * workshopSize,
    };
  });
}

/**
 * Checks a workshop the manager approves: every real arrival is one the workshop may take
 * and the workshop total stays within the maximum size. Returns a list of problems; empty means fine.
 */
export function checkWorkshopItems({
  type,
  month,
  reportDate,
  workshop = { real: 0 },
  items,
  arrivals,
  commitments,
}) {
  const problems = [];
  const { ready } = realCandidates({ type, month, reportDate, arrivals, commitments });
  const readyById = new Map(ready.map((arrival) => [Number(arrival.id), arrival]));
  const realIds = new Set();
  for (const item of items.real || []) {
    const id = Number(item.arrival_id);
    if (!readyById.has(id)) problems.push(`הגעה ${id} לא יכולה להיכנס לסדנה הזו`);
    if (realIds.has(id)) problems.push(`הגעה ${id} מופיעה פעמיים`);
    realIds.add(id);
  }
  const real = (Number(workshop.real) || 0) + realIds.size;
  if (real > FULL_WORKSHOP_MAX) problems.push(`בסדנה יותר מ-${FULL_WORKSHOP_MAX} טיפולים`);
  return [...new Set(problems)];
}

// Rows for the bot's file: one per commitment, its dates in Date1–Date10, oldest first.
export function workshopBotRows(rows) {
  const byCommitment = new Map();
  for (const row of rows) {
    if (!byCommitment.has(row.commitment_number)) {
      byCommitment.set(row.commitment_number, {
        id_number: row.patient_id,
        commitment_number: row.commitment_number,
        name: row.name || '',
        dates: [],
      });
    }
    byCommitment.get(row.commitment_number).dates.push(row.date);
  }
  return [...byCommitment.values()]
    .map((row) => {
      const sorted = [...row.dates].sort();
      return { ...row, dates: Array.from({ length: 10 }, (_, index) => sorted[index] || '') };
    })
    .sort((a, b) => a.dates[0].localeCompare(b.dates[0]) || compareCommitmentNumbers(a.commitment_number, b.commitment_number));
}

// The bot writes "בוצע בהצלחה (הוזנו X מתוך Y …)" or "נכשל - <reason>" on each row.
export const FAILURE_GROUPS = {
  not_eligible: 'מטופלת לא זכאית: לבדוק ת.ז',
  used: 'התחייבות מנוצלת באתר: הספירה שונה מהאתר',
  cancelled: 'התחייבות מבוטלת: לבקש התחייבות חדשה מקופת חולים',
  expired: 'התחייבות לא בתוקף: לבדוק את חודש הפתיחה',
  other: 'שגיאה אחרת',
};

export function failureGroup(reason) {
  const text = String(reason || '');
  if (/לא\s*זכאי/.test(text)) return 'not_eligible';
  if (/מבוטל/.test(text)) return 'cancelled';
  if (/לא\s*בתוקף|פג\s*תוקף/.test(text)) return 'expired';
  if (/מנוצל|נוצלה/.test(text)) return 'used';
  return 'other';
}

// Reads one AutomationStatus cell: done (with how many dates went in), failed, or not run yet.
export function parseBotStatus(value, requested) {
  const text = String(value ?? '').trim();
  if (!text || ['nan', 'nat', 'none'].includes(text.toLowerCase())) return { state: 'pending' };
  if (text.startsWith('נכשל')) {
    const reason = text.replace(/^נכשל\s*-?\s*/, '');
    return { state: 'failed', reason, group: failureGroup(reason) };
  }
  if (/הצלחה/.test(text)) {
    const match = text.match(/הוזנו\s+(\d+)\s+מתוך\s+(\d+)/);
    const inserted = match ? Number(match[1]) : requested;
    return { state: 'done', inserted: Math.min(inserted, requested) };
  }
  return { state: 'failed', reason: text, group: failureGroup(text) };
}
