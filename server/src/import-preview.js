// Dry-run of a patients or commitments file: suspicious rows, and for commitments
// a comparison with what the studio already has for the months in the file.
import { all } from './db.js';
import { readTable } from './excel.js';
import { normalizeId, parseMonthInput, parseType } from './logic.js';
import { digitsOf, israeliIdChecksum, looksLikeSwappedCommitment } from './checks.js';

function existingPatients(studio) {
  return new Map(all('SELECT id_number, name, phone FROM patients WHERE studio_id = ?', studio).map((row) => [row.id_number, row]));
}

function existingCommitments(studio) {
  return new Map(
    all('SELECT commitment_number, patient_id, type, commitment_month FROM commitments WHERE studio_id = ?', studio)
      .map((row) => [row.commitment_number, row]),
  );
}

export function previewPatientsImport(studio, buffer, filename) {
  const rows = readTable(buffer, filename, ['name', 'id_number']);
  const known = existingPatients(studio);
  const seen = new Map();
  const warnings = [];
  const errors = [];
  let inserted = 0;
  let updated = 0;

  for (const row of rows) {
    const idNumber = normalizeId(row.id_number);
    const name = String(row.name || '').trim();
    if (!idNumber || !name) {
      errors.push({ row: row.__row, message: 'חסרים שם או תעודת זהות תקינה' });
      continue;
    }
    if (!israeliIdChecksum(idNumber)) {
      warnings.push({ row: row.__row, message: `${name}: ספרת הביקורת של תעודת הזהות לא תקינה` });
    }
    const previous = seen.get(idNumber);
    if (previous && previous !== name) {
      warnings.push({ row: row.__row, message: `ת.ז ${idNumber} מופיעה עם שני שמות: ${previous} ו-${name}` });
    }
    seen.set(idNumber, name);
    const current = known.get(idNumber);
    if (current) {
      if (current.name !== name) {
        warnings.push({ row: row.__row, message: `ת.ז ${idNumber} כבר רשומה באתר על ${current.name}` });
      }
      updated += 1;
    } else {
      inserted += 1;
    }
  }

  return { kind: 'patients', inserted, updated, errors, warnings, rows: rows.length };
}

export function previewCommitmentsImport(studio, buffer, filename) {
  const rows = readTable(buffer, filename, ['commitment_number', 'id_number']);
  const knownPatients = existingPatients(studio);
  const knownCommitments = existingCommitments(studio);
  const warnings = [];
  const errors = [];
  const months = new Set();
  const inFile = new Set();
  let inserted = 0;
  let updated = 0;
  let patientsAdded = 0;
  let missingType = 0;

  for (const row of rows) {
    const commitmentNumber = String(row.commitment_number || '').trim();
    const patientId = normalizeId(row.id_number);
    const name = String(row.name || '').trim();
    const month = parseMonthInput(row.commitment_month || row.valid_from);
    const typeText = String(row.type || '').trim();
    const type = parseType(typeText);

    if (
      looksLikeSwappedCommitment(commitmentNumber, row.id_number)
      || looksLikeSwappedCommitment(commitmentNumber, patientId)
      || (commitmentNumber && knownPatients.has(normalizeId(commitmentNumber) || commitmentNumber))
    ) {
      warnings.push({ row: row.__row, message: `${name || patientId || row.id_number}: נראה שתעודת הזהות ומספר ההתחייבות הוחלפו` });
    }
    if (!commitmentNumber || !patientId) {
      errors.push({ row: row.__row, message: 'חסרים מספר התחייבות או תעודת זהות תקינה' });
      continue;
    }
    if (!month) {
      errors.push({ row: row.__row, message: 'חודש פתיחת ההתחייבות לא תקין' });
      continue;
    }
    if (typeText && !type) {
      errors.push({ row: row.__row, message: 'סוג ההתחייבות צריך להיות דיאטנית, ילדים או גיל שלישי' });
      continue;
    }
    if (!type) missingType += 1;
    if (digitsOf(commitmentNumber) === digitsOf(patientId) && digitsOf(patientId).length >= 8) {
      warnings.push({ row: row.__row, message: `${name || patientId}: מספר ההתחייבות זהה לתעודת הזהות` });
    }
    if (!israeliIdChecksum(patientId)) {
      warnings.push({ row: row.__row, message: `${name || patientId}: ספרת הביקורת של תעודת הזהות לא תקינה` });
    }
    const currentPatient = knownPatients.get(patientId);
    if (currentPatient && name && currentPatient.name !== name) {
      warnings.push({ row: row.__row, message: `ת.ז ${patientId} כבר רשומה באתר על ${currentPatient.name}` });
    }
    if (!currentPatient && name) patientsAdded += 1;
    if (!currentPatient && !name) {
      errors.push({ row: row.__row, message: 'אין מטופלת עם תעודת הזהות הזו, ואין שם בשורה' });
      continue;
    }
    const current = knownCommitments.get(commitmentNumber);
    if (current && current.patient_id !== patientId) {
      warnings.push({
        row: row.__row,
        message: `מספר ההתחייבות ${commitmentNumber} כבר שייך באתר למטופלת אחרת`,
      });
    }
    months.add(month);
    inFile.add(commitmentNumber);
    if (current) updated += 1;
    else inserted += 1;
  }

  const missingFromFile = [];
  for (const commitment of knownCommitments.values()) {
    if (months.has(commitment.commitment_month) && !inFile.has(commitment.commitment_number)) {
      missingFromFile.push(commitment);
    }
  }
  if (missingFromFile.length) {
    warnings.push({
      row: 0,
      message: `${missingFromFile.length} התחייבויות שכבר באתר בחודשי הקובץ לא מופיעות בקובץ`,
    });
  }

  return {
    kind: 'commitments',
    inserted,
    updated,
    patients_added: patientsAdded,
    missing_type: missingType,
    months: [...months].sort(),
    missing_from_file: missingFromFile.slice(0, 20).map((item) => item.commitment_number),
    errors,
    warnings,
    rows: rows.length,
  };
}

export function previewTypeImport(studio, buffer, filename) {
  const rows = readTable(buffer, filename, ['commitment_number', 'id_number']);
  const known = existingCommitments(studio);
  const warnings = [];
  const errors = [];
  let updated = 0;

  for (const row of rows) {
    const commitmentNumber = String(row.commitment_number || '').trim();
    const patientId = normalizeId(row.id_number);
    const type = parseType(row.type);
    if (!commitmentNumber || !patientId) {
      errors.push({ row: row.__row, message: 'חסרים מספר התחייבות או תעודת זהות' });
      continue;
    }
    if (!type) {
      errors.push({ row: row.__row, message: 'חסר סוג התחייבות מהבוט' });
      continue;
    }
    const current = known.get(commitmentNumber);
    if (!current) {
      warnings.push({ row: row.__row, message: `התחייבות ${commitmentNumber} לא נמצאת באתר` });
      continue;
    }
    if (current.patient_id !== patientId) {
      warnings.push({ row: row.__row, message: `התחייבות ${commitmentNumber} רשומה באתר על ת.ז אחרת` });
      continue;
    }
    updated += 1;
  }

  return { kind: 'types', updated, errors, warnings, rows: rows.length };
}
