import { describe, expect, test } from 'vitest';
import { EMPTY_FILTERS, filterHistory, historyCounts, sortHistory } from './filter';

const rows = [
  {
    key: 'arrival:1', kind: 'real', kind_label: 'הגעה', date: '2026-11-02', month: '2026-11',
    patient_name: 'רונית אברהם', id_number: '012345678', patient_id: '012345678', phone: '050-1112233',
    commitment_number: 'C-1001', workshop_number: '20901', treatment_type: 'dietitian',
    treatment_label: 'דיאטנית', status: 'last', status_label: '✔ הגעה אחרונה להתחייבות',
    report_status: 'confirmed', report_status_label: 'נקלט בקופת חולים', correction: '', visit_number: 10,
  },
  {
    key: 'arrival:2', kind: 'real', kind_label: 'הגעה', date: '2026-10-08', month: '2026-10',
    patient_name: 'יעל כהן', id_number: '034567890', patient_id: '034567890', phone: '',
    commitment_number: 'C-3001', workshop_number: '', treatment_type: 'dietitian',
    treatment_label: 'דיאטנית', status: 'ok', status_label: '✔ תקין',
    report_status: '', report_status_label: 'לא דווח', correction: '', visit_number: 1,
  },
  {
    key: 'arrival:3', kind: 'real', kind_label: 'הגעה', date: '2026-11-04', month: '2026-11',
    patient_name: 'אסנת אור', id_number: '311111111', patient_id: '311111111', phone: '',
    commitment_number: 'W-OLD', workshop_number: '20901', treatment_type: 'dietitian',
    treatment_label: 'דיאטנית', status: 'ok', status_label: '✔ תקין',
    report_status: 'sent', report_status_label: 'אין אישור קליטה', correction: '', visit_number: 2,
  },
];

describe('filterHistory', () => {
  test('finds a row by commitment, id, workshop or a free search', () => {
    expect(filterHistory(rows, { ...EMPTY_FILTERS, commitment: 'C-1001' }).map((row) => row.key)).toEqual(['arrival:1']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, id_number: '34567890' }).map((row) => row.key)).toEqual(['arrival:2']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, workshop: '20901' }).map((row) => row.key)).toEqual(['arrival:1', 'arrival:3']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, q: 'אסנת' }).map((row) => row.key)).toEqual(['arrival:3']);
  });

  test('keeps a date range, a month, and unreported rows', () => {
    expect(filterHistory(rows, { ...EMPTY_FILTERS, from: '01/11/2026', to: '30/11/2026' }).map((row) => row.key))
      .toEqual(['arrival:1', 'arrival:3']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, month: '10/2026' }).map((row) => row.key)).toEqual(['arrival:2']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, report: 'unreported' }).map((row) => row.key)).toEqual(['arrival:2']);
    expect(filterHistory(rows, { ...EMPTY_FILTERS, report: 'confirmed' }).map((row) => row.key)).toEqual(['arrival:1']);
  });
});

describe('sortHistory and counts', () => {
  test('sorts by date and counts arrivals and reported rows', () => {
    expect(sortHistory(rows, 'date', 'asc').map((row) => row.date)).toEqual(['2026-10-08', '2026-11-02', '2026-11-04']);
    expect(historyCounts(rows)).toEqual({ total: 3, arrivals: 3, reported: 2 });
  });
});
