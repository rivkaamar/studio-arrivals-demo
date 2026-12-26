// Checks that mark rows for review. Nothing here blocks a save: a duplicate
// arrival can be real, and sample ids do not all pass the check digit.
import { studioRules } from './studios.js';
import { isTreatmentType, normalizeId } from './logic.js';

export function israelToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function israeliIdChecksum(value) {
  const id = normalizeId(value);
  if (!id) return false;
  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    let digit = Number(id[index]) * (index % 2 === 0 ? 1 : 2);
    if (digit > 9) digit -= 9;
    sum += digit;
  }
  return sum % 10 === 0;
}

export function digitsOf(value) {
  return String(value ?? '').replace(/\D/g, '');
}

// Health-fund commitment numbers are often 9 digits, so a 9-digit commitment alone is not a swap.
// Some studio files swapped when the commitment equalled the id, or when the id column had 10 digits.
export function looksLikeSwappedCommitment(commitmentNumber, idNumber) {
  const commitmentDigits = digitsOf(commitmentNumber);
  const idDigits = digitsOf(idNumber);
  if (!commitmentDigits) return false;
  if (idDigits && commitmentDigits === idDigits) return true;
  if (commitmentDigits.length === 9 && idDigits.length >= 10) return true;
  return false;
}

export function idForBot(studio, idNumber) {
  const id = String(idNumber || '');
  if (!studioRules(studio)?.stripLeadingZeros) return id;
  return id.replace(/^0+/, '') || id;
}

export function commitmentAccount(studio, month) {
  const accounts = studioRules(studio)?.accounts;
  if (!accounts?.length || !month) return null;
  return accounts.find((account) => (!account.from || month >= account.from) && (!account.until || month <= account.until)) || null;
}

function monthEnd(month) {
  const [year, number] = String(month).split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

function nextMonth(month) {
  const [year, number] = String(month).split('-').map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
}

function pushFlag(map, key, text) {
  const list = map.get(key) || [];
  if (!list.includes(text)) list.push(text);
  map.set(key, list);
}

// patients, commitments and arrivals after assignArrivals. today is YYYY-MM-DD.
export function flagSheet({ studio, patients, commitments, arrivals, today = israelToday() }) {
  const patientFlags = new Map();
  const commitmentFlags = new Map();
  const arrivalFlags = new Map();
  const namesById = new Map(patients.map((patient) => [patient.id_number, patient.name]));
  const idsByName = new Map();
  for (const patient of patients) {
    const name = String(patient.name || '').trim();
    if (!name) continue;
    const list = idsByName.get(name) || [];
    list.push(patient.id_number);
    idsByName.set(name, list);
  }

  for (const patient of patients) {
    if (!israeliIdChecksum(patient.id_number)) {
      pushFlag(patientFlags, patient.id_number, 'ספרת הביקורת של תעודת הזהות לא תקינה');
    }
    const sameName = idsByName.get(String(patient.name || '').trim()) || [];
    if (sameName.length > 1) {
      pushFlag(patientFlags, patient.id_number, 'אותו שם ליותר ממטופלת אחת');
    }
  }

  const owners = new Map();
  for (const commitment of commitments) {
    const number = commitment.commitment_number;
    const previous = owners.get(number);
    if (previous && previous !== commitment.patient_id) {
      pushFlag(commitmentFlags, number, 'מספר ההתחייבות שייך ליותר ממטופלת אחת');
    }
    owners.set(number, commitment.patient_id);
    if (!commitment.type) pushFlag(commitmentFlags, number, 'חסר סוג התחייבות');
    else if (!isTreatmentType(commitment.type)) pushFlag(commitmentFlags, number, commitment.type);
    if (
      looksLikeSwappedCommitment(number, commitment.patient_id)
      || patients.some((patient) => digitsOf(patient.id_number) === digitsOf(number))
    ) {
      pushFlag(commitmentFlags, number, 'נראה שמספר ההתחייבות ותעודת הזהות הוחלפו');
    }
    if (commitment.patient_id && !israeliIdChecksum(commitment.patient_id)) {
      pushFlag(commitmentFlags, number, 'ספרת הביקורת של תעודת הזהות לא תקינה');
    }
  }

  const sameDay = new Map();
  for (const arrival of arrivals) {
    if (!arrival.patient_id || !arrival.date) continue;
    const key = `${arrival.patient_id}|${arrival.date}`;
    sameDay.set(key, (sameDay.get(key) || 0) + 1);
  }

  for (const arrival of arrivals) {
    const flags = [];
    if (arrival.date && arrival.date > today) flags.push('תאריך עתידי');
    if (arrival.patient_id && (sameDay.get(`${arrival.patient_id}|${arrival.date}`) || 0) > 1) {
      flags.push('אותה מטופלת פעמיים באותו יום');
    }
    if (arrival.status === 'unknown_name') flags.push('השם לא נמצא ברשימה');
    if (arrival.status === 'no_commitment') flags.push('אין התחייבות תקפה בתאריך הזה');
    if (arrival.status === 'overflow') flags.push('גלישה מעבר ל-10');
    if (arrival.patient_id && !israeliIdChecksum(arrival.patient_id)) {
      flags.push('ספרת הביקורת של תעודת הזהות לא תקינה');
    }
    const created = String(arrival.created_at || '').slice(0, 10);
    const arrivalMonth = String(arrival.date || '').slice(0, 7);
    // Only the month right after: a later import of old sheets is not a late recording.
    if (arrivalMonth && created && created > monthEnd(arrivalMonth) && created.slice(0, 7) === nextMonth(arrivalMonth)) {
      flags.push('נרשמה אחרי סוף החודש');
    }
    if (arrival.commitment_number) {
      const commitment = commitments.find((item) => item.commitment_number === arrival.commitment_number);
      if (commitment && !commitment.type) flags.push('להתחייבות אין סוג');
      else if (commitment && !isTreatmentType(commitment.type)) flags.push(commitment.type);
    }
    if (flags.length) arrivalFlags.set(arrival.id, flags);
  }

  const review = [];
  for (const arrival of arrivals) {
    const flags = arrivalFlags.get(arrival.id) || [];
    if (!flags.length) continue;
    review.push({
      key: `arrival:${arrival.id}`,
      kind: 'arrival',
      date: arrival.date,
      month: String(arrival.date || '').slice(0, 7),
      name: arrival.name || arrival.patient_name || '',
      id_number: arrival.id_number || arrival.patient_id || '',
      commitment_number: arrival.commitment_number || '',
      status_label: arrival.status_label || '',
      reason: flags.join(' · '),
    });
  }
  for (const patient of patients) {
    const flags = patientFlags.get(patient.id_number) || [];
    if (!flags.length) continue;
    review.push({
      key: `patient:${patient.id_number}`,
      kind: 'patient',
      date: '',
      month: '',
      name: patient.name,
      id_number: patient.id_number,
      commitment_number: '',
      status_label: '',
      reason: flags.join(' · '),
    });
  }
  for (const commitment of commitments) {
    const flags = commitmentFlags.get(commitment.commitment_number) || [];
    if (!flags.length) continue;
    review.push({
      key: `commitment:${commitment.commitment_number}`,
      kind: 'commitment',
      date: '',
      month: commitment.commitment_month || '',
      name: namesById.get(commitment.patient_id) || commitment.patient_name || '',
      id_number: commitment.patient_id || '',
      commitment_number: commitment.commitment_number,
      status_label: commitment.status_label || '',
      reason: flags.join(' · '),
    });
  }

  return {
    patients: patients.map((patient) => ({
      ...patient,
      flags: patientFlags.get(patient.id_number) || [],
      review_label: (patientFlags.get(patient.id_number) || []).join(' · '),
    })),
    commitments: commitments.map((commitment) => ({
      ...commitment,
      flags: commitmentFlags.get(commitment.commitment_number) || [],
      review_label: (commitmentFlags.get(commitment.commitment_number) || []).join(' · '),
    })),
    arrivals: arrivals.map((arrival) => ({
      ...arrival,
      flags: arrivalFlags.get(arrival.id) || [],
      review_label: (arrivalFlags.get(arrival.id) || []).join(' · '),
    })),
    review,
  };
}
