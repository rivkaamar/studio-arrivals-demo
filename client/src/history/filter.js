import { normalizeId, parseDateInput, parseMonthInput } from '../format';

export const EMPTY_FILTERS = {
  q: '',
  from: '',
  to: '',
  month: '',
  commitment: '',
  id_number: '',
  name: '',
  workshop: '',
  type: '',
  kind: '',
  report: '',
  status: '',
};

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

export function filterHistory(rows, filters = EMPTY_FILTERS) {
  const q = String(filters.q || '').trim().toLowerCase();
  const from = filters.from ? parseDateInput(filters.from) : '';
  const to = filters.to ? parseDateInput(filters.to) : '';
  const month = filters.month ? parseMonthInput(filters.month) : '';
  const commitment = String(filters.commitment || '').trim();
  const idNumber = String(filters.id_number || '').trim();
  const idNorm = idNumber ? (normalizeId(idNumber) || idNumber) : '';
  const workshop = String(filters.workshop || '').trim();
  const type = String(filters.type || '').trim();
  const kind = String(filters.kind || '').trim();
  const report = String(filters.report || '').trim();
  const status = String(filters.status || '').trim();
  const name = String(filters.name || '').trim();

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

export function sortHistory(rows, key, direction) {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = a[key];
    const right = b[key];
    if (left == null && right == null) return 0;
    if (left == null || left === '') return 1;
    if (right == null || right === '') return -1;
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * sign;
    return String(left).localeCompare(String(right), 'he', { numeric: true }) * sign;
  });
}

export function historyCounts(rows) {
  return {
    total: rows.length,
    arrivals: rows.filter((row) => row.kind === 'real').length,
    reported: rows.filter((row) => row.report_status).length,
  };
}

export function filtersQuery(filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

export function activeFilterCount(filters) {
  return Object.values(filters).filter(Boolean).length;
}
