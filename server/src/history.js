// Every arrival of a studio, across all months, plus what the workshop report sent
// to the health fund.
import { all } from './db.js';
import { TREATMENT_TYPES, normalizeId, parseDateInput, parseMonthInput } from './logic.js';
import { computeSheet, httpError, loadRaw } from './sheet.js';
import { studioRules } from './studios.js';

const REPORT_LABELS = {
  sent: 'אין אישור קליטה',
  confirmed: 'נקלט בקופת חולים',
};

function reportLabel(status, correction) {
  if (correction === 'needed') return 'לתיקון בקופת חולים';
  if (correction === 'done') return 'תוקן בקופת חולים';
  if (!status) return 'לא דווח';
  return REPORT_LABELS[status] || status;
}

function reportFields(report) {
  if (!report) {
    return {
      workshop_number: '',
      report_status: '',
      report_status_label: 'לא דווח',
      correction: '',
      report_row_id: null,
      batch_id: null,
      report_date: '',
      removable: false,
    };
  }
  const waiting = report.result_at == null && report.started_at == null && report.status === 'sent';
  return {
    workshop_number: report.workshop_number || '',
    report_status: report.status || '',
    report_status_label: reportLabel(report.status, report.correction),
    correction: report.correction || '',
    report_row_id: report.id,
    batch_id: report.batch_id,
    report_date: report.report_date || '',
    removable: false,
  };
}

function loadReports(studio) {
  return all(
    `SELECT r.id, r.workshop_number, r.batch_id, r.kind, r.patient_id, r.commitment_number, r.date,
            r.arrival_id, r.status, r.correction, b.report_date, b.started_at, b.result_at
     FROM report_rows r
     JOIN report_batches b ON b.id = r.batch_id
     WHERE r.studio_id = ?`,
    studio,
  );
}

// All history of one studio: every arrival, the workshop it was reported in,
// and reported rows whose arrival was later deleted.
// The screen is for the manager only.
export function historyRows(studio) {
  const raw = loadRaw(studio);
  const sheet = computeSheet(raw);
  const patients = new Map(raw.patients.map((patient) => [patient.id_number, patient]));
  const commitments = new Map(sheet.commitments.map((item) => [item.commitment_number, item]));
  const reports = studioRules(studio)?.workshopReport ? loadReports(studio) : [];
  const byArrival = new Map();
  const orphans = [];
  const arrivalIds = new Set(sheet.arrivals.map((arrival) => arrival.id));

  for (const report of reports) {
    if (report.arrival_id && arrivalIds.has(report.arrival_id)) byArrival.set(report.arrival_id, report);
    else orphans.push(report);
  }

  const rows = sheet.arrivals.map((arrival) => {
    const patient = arrival.patient_id ? patients.get(arrival.patient_id) : null;
    return {
      key: `arrival:${arrival.id}`,
      kind: 'real',
      kind_label: 'הגעה',
      arrival_id: arrival.id,
      date: arrival.date,
      month: String(arrival.date || '').slice(0, 7),
      patient_id: arrival.patient_id || '',
      patient_name: arrival.name || arrival.patient_name || '',
      id_number: arrival.id_number || '',
      phone: patient?.phone || '',
      treatment_type: arrival.treatment_type || '',
      treatment_label: arrival.treatment_label || '',
      commitment_number: arrival.commitment_number || '',
      commitment_month: arrival.commitment_month || '',
      visit_number: arrival.visit_number,
      status: arrival.status || '',
      status_label: arrival.status_label || '',
      in_sheet: true,
      editable: true,
      ...reportFields(byArrival.get(arrival.id)),
    };
  });

  for (const orphan of orphans) {
      const patient = patients.get(orphan.patient_id);
      const commitment = commitments.get(orphan.commitment_number);
      // A reported treatment with no arrival id was already at health fund, and was never on this sheet.
      // A reported arrival whose sheet row was deleted keeps the deleted label.
      const offSheet = !orphan.arrival_id;
      rows.push({
        key: `report:${orphan.id}`,
        kind: 'real',
        kind_label: 'הגעה',
        arrival_id: orphan.arrival_id,
        date: orphan.date,
        month: String(orphan.date || '').slice(0, 7),
        patient_id: orphan.patient_id,
        patient_name: patient?.name || '',
        id_number: orphan.patient_id,
        phone: patient?.phone || '',
        treatment_type: commitment?.type || '',
        treatment_label: commitment?.type_label || '',
        commitment_number: orphan.commitment_number,
        commitment_month: commitment?.commitment_month || '',
        visit_number: null,
        status: offSheet ? 'off_sheet' : 'missing',
        status_label: offSheet ? 'לא בגיליון' : 'נמחקה מהגיליון',
        in_sheet: false,
        editable: false,
        ...reportFields(orphan),
      });
    }

  rows.sort((a, b) => b.date.localeCompare(a.date) || String(b.key).localeCompare(String(a.key)));
  return rows;
}

function textOf(row) {
  return [
    row.patient_name,
    row.id_number,
    row.phone,
    row.commitment_number,
    row.workshop_number,
    row.date,
    row.treatment_label,
    row.status_label,
    row.kind_label,
    row.report_status_label,
  ].join(' ').toLowerCase();
}

export function filterHistory(rows, query = {}) {
  const q = String(query.q || '').trim().toLowerCase();
  const from = query.from ? parseDateInput(query.from) : '';
  const to = query.to ? parseDateInput(query.to) : '';
  if (query.from && !from) throw httpError('תאריך התחלה לא תקין');
  if (query.to && !to) throw httpError('תאריך סיום לא תקין');
  const month = query.month ? parseMonthInput(query.month) : '';
  if (query.month && !month) throw httpError('חודש לא תקין');
  const commitment = String(query.commitment || '').trim();
  const idNumber = String(query.id_number || '').trim();
  const idNorm = idNumber ? (normalizeId(idNumber) || idNumber) : '';
  const workshop = String(query.workshop || '').trim();
  const type = String(query.type || '').trim();
  const kind = String(query.kind || '').trim();
  const report = String(query.report || '').trim();
  const status = String(query.status || '').trim();
  const name = String(query.name || '').trim();

  return rows.filter((row) => {
    if (from && row.date < from) return false;
    if (to && row.date > to) return false;
    if (month && row.month !== month) return false;
    if (commitment && !String(row.commitment_number).includes(commitment)) return false;
    if (idNorm && !String(row.id_number).includes(idNorm) && !String(row.patient_id).includes(idNorm)) return false;
    if (workshop && !String(row.workshop_number).includes(workshop)) return false;
    if (type && row.treatment_type !== type) return false;
    if (kind && row.kind !== kind) return false;
    if (status && row.status !== status) return false;
    if (name && !String(row.patient_name).includes(name)) return false;
    if (report === 'unreported' && row.report_status) return false;
    if (report === 'reported' && !row.report_status) return false;
    if (report === 'sent' && row.report_status !== 'sent') return false;
    if (report === 'confirmed' && row.report_status !== 'confirmed') return false;
    if (report === 'correction' && row.correction !== 'needed') return false;
    if (q && !textOf(row).includes(q)) return false;
    return true;
  });
}

export function historyPayload(studio, query) {
  const allRows = historyRows(studio);
  const rows = filterHistory(allRows, query);
  const months = [...new Set(allRows.map((row) => row.month).filter(Boolean))].sort();
  const workshops = [...new Set(allRows.map((row) => row.workshop_number).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return {
    rows,
    months,
    workshops,
    counts: {
      total: rows.length,
      arrivals: rows.filter((row) => row.kind === 'real').length,
        reported: rows.filter((row) => row.report_status).length,
    },
  };
}
