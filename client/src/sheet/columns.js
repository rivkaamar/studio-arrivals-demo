import {
  TYPE_OPTIONS,
  formatIsoDate,
  formatMonth,
  normalizeId,
  parseDateInput,
  parseMonthInput,
  parseType,
  reviewClass,
  statusClass,
} from '../format';

// The columns of each sheet: what a cell shows, what it shows while editing,
// and how typed text is parsed and checked before it goes to the server.

export function patientSuggestions(patients, query, asId = false) {
  const text = query.trim();
  return patients
    .filter((patient) => (
      !text
      || patient.name.includes(text)
      || patient.id_number.includes(text)
      || (patient.phone || '').includes(text)
    ))
    .slice(0, 8)
    .map((patient) => ({
      key: patient.id_number,
      label: asId ? patient.id_number : patient.name,
      hint: asId ? patient.name : `${patient.id_number}${patient.phone ? ` · ${patient.phone}` : ''}`,
      value: asId ? patient.id_number : { patient_id: patient.id_number, patient_name: patient.name },
    }));
}

function reviewColumn(width) {
  return {
    key: 'review_label',
    title: 'בדיקה',
    width,
    getValue: (row) => row.review_label || '',
    getEditValue: (row) => row.review_label || '',
    getClass: (row) => reviewClass(row),
    parse: (text) => text,
  };
}

// rules: the current studio's settings from the server (studios.js), such as showLastCommitment.
// options.showReview: the manager's review column and its yellow marks.
export function buildColumns(view, patients, rules, options = {}) {
  const showReview = options.showReview !== false;
  if (view === 'patients') {
    return [
      {
        key: 'name',
        title: 'שם',
        width: 220,
        editable: true,
        getValue: (row) => row.name || '',
        getEditValue: (row) => row.name || '',
        parse: (text) => {
          const name = text.trim();
          if (!name) return '';
          return name;
        },
      },
      {
        key: 'id_number',
        title: 'ת.ז',
        width: 140,
        editable: true,
        align: 'center',
        getValue: (row) => row.id_number || '',
        getEditValue: (row) => row.id_number || '',
        parse: (text) => {
          if (!text.trim()) return '';
          const idNumber = normalizeId(text);
          if (!idNumber) throw new Error('תעודת זהות לא תקינה. עד 9 ספרות');
          return idNumber;
        },
        getClass: (row) => (showReview ? reviewClass(row) : ''),
      },
      {
        key: 'phone',
        title: 'טלפון',
        width: 160,
        editable: true,
        align: 'center',
        getValue: (row) => row.phone || '',
        getEditValue: (row) => row.phone || '',
        parse: (text) => text.trim(),
      },
      ...(showReview ? [reviewColumn(240)] : []),
    ];
  }

  if (view === 'review') {
    return [
      locked('date_label', 'תאריך', 110, true),
      locked('name', 'שם', 160),
      locked('id_number', 'ת.ז', 120, true),
      locked('commitment_number', 'מספר התחייבות', 140, true),
      locked('status_label', 'סטטוס', 180),
      {
        ...locked('reason', 'סיבה', 320),
        getClass: () => 'st-review',
      },
    ];
  }

  if (view === 'commitments') {
    return [
      {
        key: 'commitment_number',
        title: 'מספר התחייבות',
        width: 150,
        editable: true,
        align: 'center',
        getValue: (row) => row.commitment_number || '',
        getEditValue: (row) => row.commitment_number || '',
        parse: (text) => text.trim(),
      },
      {
        key: 'patient_id',
        title: 'ת.ז',
        width: 140,
        editable: true,
        align: 'center',
        suggest: (query) => patientSuggestions(patients, query, true),
        getValue: (row) => row.patient_id || '',
        getEditValue: (row) => row.patient_id || '',
        parse: (text) => {
          const trimmed = text.trim();
          if (!trimmed) return '';
          const idNumber = normalizeId(trimmed);
          if (idNumber && patients.some((patient) => patient.id_number === idNumber)) return idNumber;
          const matches = patients.filter((patient) => patient.name === trimmed);
          if (matches.length === 1) return matches[0].id_number;
          throw new Error('המטופלת לא נמצאה');
        },
      },
      {
        key: 'patient_name',
        title: 'שם',
        width: 170,
        getValue: (row) => row.patient_name || '',
        getEditValue: (row) => row.patient_name || '',
        parse: (text) => text,
      },
      {
        key: 'type',
        title: 'סוג',
        width: 220,
        editable: true,
        align: 'center',
        suggest: (query) => TYPE_OPTIONS
          .filter((option) => option.label.includes(query.trim()))
          .map((option) => ({ key: option.code, label: option.label, value: option.code })),
        getValue: (row) => row.type_label || '',
        getEditValue: (row) => row.type_label || '',
        parse: (text) => {
          if (!text.trim()) return '';
          const code = parseType(text);
          if (!code) throw new Error('הסוג צריך להיות דיאטנית, ילדים או גיל שלישי');
          return code;
        },
        getClass: (row) => {
          if (row.draft) return '';
          if (!row.type) return showReview ? 'st-review' : '';
          return TYPE_OPTIONS.some((option) => option.code === row.type) ? '' : 'st-bad';
        },
      },
      monthColumn('commitment_month', 'התחייבות מחודש'),
      {
        key: 'valid_until',
        title: 'תקפה עד',
        width: 110,
        align: 'center',
        getValue: (row) => formatMonth(row.valid_until || ''),
        getEditValue: (row) => formatMonth(row.valid_until || ''),
        parse: (text) => text,
      },
      {
        key: 'prior_arrivals',
        title: 'הגעות קודמות',
        width: 120,
        editable: true,
        align: 'center',
        getValue: (row) => (row.prior_arrivals === '' || row.prior_arrivals == null ? '' : String(row.prior_arrivals)),
        getEditValue: (row) => (row.prior_arrivals === '' || row.prior_arrivals == null ? '' : String(row.prior_arrivals)),
        parse: (text) => {
          if (!String(text).trim()) return '';
          if (!/^\d+$/.test(String(text).trim())) throw new Error('הגעות קודמות צריך להיות מספר בין 0 ל-10');
          const number = Number(text);
          if (number > 10) throw new Error('התחייבות מכסה עד 10 הגעות');
          return number;
        },
      },
      lockedNumber('used', 'כמה הגעות השתמשו', 150),
      lockedNumber('remaining', 'נותרו', 90),
      {
        key: 'status_label',
        title: 'סטטוס',
        width: 110,
        align: 'center',
        getValue: (row) => row.status_label || '',
        getEditValue: (row) => row.status_label || '',
        getClass: (row) => (row.draft ? '' : statusClass(row.commitment_status)),
        parse: (text) => text,
      },
      ...(showReview ? [{
        ...reviewColumn(240),
        getClass: (row) => (row.draft ? '' : reviewClass(row)),
      }] : []),
    ];
  }

  return [
    {
      key: 'date',
      title: 'תאריך',
      width: 118,
      editable: true,
      picker: 'date',
      align: 'center',
      getValue: (row) => formatIsoDate(row.date),
      getEditValue: (row) => formatIsoDate(row.date),
      parse: (text) => {
        if (!text.trim()) return '';
        const date = parseDateInput(text);
        if (!date) throw new Error('תאריך לא תקין. לדוגמה 23/11/2026');
        return date;
      },
    },
    {
      key: 'name',
      title: 'שם',
      width: 150,
      editable: true,
      suggest: (query) => patientSuggestions(patients, query),
      getValue: (row) => row.patient_name || row.name || '',
      getEditValue: (row) => row.patient_name || row.name || '',
      parse: (text) => {
        const name = text.trim();
        if (!name) return { patient_id: null, patient_name: '' };
        const idNumber = normalizeId(name);
        if (idNumber) {
          const byId = patients.find((patient) => patient.id_number === idNumber);
          if (byId) return { patient_id: byId.id_number, patient_name: byId.name };
        }
        const matches = patients.filter((patient) => patient.name === name);
        if (matches.length === 1) return { patient_id: matches[0].id_number, patient_name: matches[0].name };
        return { patient_id: null, patient_name: name };
      },
    },
    locked('id_number', 'ת.ז', 130, true),
    locked('treatment_label', 'סוג טיפול', 120, true),
    locked('commitment_number', 'מספר התחייבות', 150, true),
    {
      ...locked('commitment_month', 'התחייבות מחודש', 120, true),
      getValue: (row) => formatMonth(row.commitment_month),
      getEditValue: (row) => formatMonth(row.commitment_month),
    },
    ...(rules?.showLastCommitment ? [{
      ...locked('last_commitment_month', 'התחייבות אחרונה מחודש', 150, true),
      getValue: (row) => formatMonth(row.last_commitment_month),
      getEditValue: (row) => formatMonth(row.last_commitment_month),
    }] : []),
    {
      ...locked('visit_number', 'מספר הגעה', 110, true),
      getValue: (row) => (row.visit_number == null ? '' : String(row.visit_number)),
    },
    {
      key: 'status_label',
      title: 'סטטוס',
      width: 200,
      getValue: (row) => row.status_label || '',
      getEditValue: (row) => row.status_label || '',
      getClass: (row) => (row.draft ? '' : statusClass(row.status)),
      parse: (text) => text,
    },
    ...(showReview ? [{
      ...reviewColumn(220),
      getClass: (row) => (row.draft ? '' : reviewClass(row)),
    }] : []),
  ];
}

function locked(key, title, width, center = false) {
  return {
    key,
    title,
    width,
    align: center ? 'center' : undefined,
    getValue: (row) => (row[key] == null ? '' : String(row[key])),
    getEditValue: (row) => (row[key] == null ? '' : String(row[key])),
    parse: (text) => text,
  };
}

function lockedNumber(key, title, width) {
  return locked(key, title, width, true);
}

function monthColumn(key, title) {
  return {
    key,
    title,
    width: 110,
    editable: true,
    picker: 'month',
    align: 'center',
    getValue: (row) => formatMonth(row[key]),
    getEditValue: (row) => formatMonth(row[key]),
    parse: (text) => {
      if (!text.trim()) return '';
      const month = parseMonthInput(text);
      if (!month) throw new Error('חודש לא תקין. לדוגמה 11/2026');
      return month;
    },
  };
}
