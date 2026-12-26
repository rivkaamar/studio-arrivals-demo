// Load The health fund's site export of treatments that were already reported, into the
// workshop report tables. The arrivals sheet itself is left as it is.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { all, get, run, withTransaction } from './db.js';
import { readHmoTreatments } from './excel.js';
import { FULL_WORKSHOP_MAX, FULL_WORKSHOP_MIN } from './logic.js';
import { httpError } from './sheet.js';
import { studioRules } from './studios.js';

const OPEN_WORKSHOP_TARGET = 96;

export function treatmentType(treatment) {
  const text = String(treatment || '');
  if (text.includes('דיאטנית')) return 'dietitian';
  if (text.includes('ילדים')) return 'children';
  if (text.includes('גיל השלישי') || text.includes('גיל שלישי')) return 'senior';
  return '';
}

function commitmentKey(value) {
  return String(value || '').trim().replace(/^0+(?=\d)/, '');
}

// The health fund's export often drops the check digit and then pads the id back to 9 digits.
function idFits(patientId, hmoId) {
  if (!hmoId) return true;
  if (patientId === hmoId) return true;
  const digits = String(patientId || '').replace(/\D/g, '');
  return digits.length === 9 && digits.slice(0, 8).padStart(9, '0') === hmoId;
}

function workshopTarget(count) {
  if (count >= FULL_WORKSHOP_MIN) return Math.min(count, FULL_WORKSHOP_MAX);
  return OPEN_WORKSHOP_TARGET;
}

export function importReportedTreatments(studio, buffer, filename, { apply = false, actor = 'import' } = {}) {
  if (!studioRules(studio)?.workshopReport) throw httpError('הדיווח לפי סדנאות הוא לסטודיו בטא ולסטודיו גמא בלבד');
  const existing = get('SELECT COUNT(*) AS n FROM report_rows WHERE studio_id = ?', studio);
  if (Number(existing.n) > 0) throw httpError('לסטודיו כבר יש דיווחי סדנה. לא מייבאים עליהם קובץ ישן');

  const treatments = readHmoTreatments(buffer, filename);
  const commitments = new Map(
    all('SELECT commitment_number, patient_id, type FROM commitments WHERE studio_id = ?', studio)
      .map((row) => [commitmentKey(row.commitment_number), row]),
  );
  const arrivals = all('SELECT id, date, patient_id FROM arrivals WHERE studio_id = ? ORDER BY id', studio);
  const arrivalsByPatientDate = new Map();
  for (const arrival of arrivals) {
    if (!arrival.patient_id) continue;
    const key = `${arrival.patient_id}|${arrival.date}`;
    const list = arrivalsByPatientDate.get(key) || [];
    list.push(arrival.id);
    arrivalsByPatientDate.set(key, list);
  }

  const skipped = { fitness: 0, noWorkshop: 0, unknownType: 0, missingCommitment: 0, idMismatch: 0 };
  const kept = [];
  for (const row of treatments) {
    if (String(row.treatment).includes('התעמלות')) {
      skipped.fitness += 1;
      continue;
    }
    if (!row.workshop) {
      skipped.noWorkshop += 1;
      continue;
    }
    const type = treatmentType(row.treatment);
    if (!type) {
      skipped.unknownType += 1;
      continue;
    }
    const commitment = commitments.get(commitmentKey(row.commitment_number));
    if (!commitment) {
      skipped.missingCommitment += 1;
      continue;
    }
    if (!idFits(commitment.patient_id, row.id_number)) {
      skipped.idMismatch += 1;
      continue;
    }
    kept.push({ ...row, type, patient_id: commitment.patient_id, commitment_number: commitment.commitment_number });
  }

  const usedArrivals = new Set();
  const workshops = new Map();
  let matched = 0;
  let offSheet = 0;
  for (const row of kept) {
    const ids = arrivalsByPatientDate.get(`${row.patient_id}|${row.date}`) || [];
    const arrivalId = ids.find((id) => !usedArrivals.has(id)) || null;
    if (arrivalId) {
      usedArrivals.add(arrivalId);
      matched += 1;
    } else {
      offSheet += 1;
    }
    const workshop = workshops.get(row.workshop) || { number: row.workshop, type: row.type, rows: [] };
    if (workshop.type !== row.type) throw httpError(`בסדנה ${row.workshop} יש יותר מסוג טיפול אחד`);
    workshop.rows.push({ ...row, arrival_id: arrivalId });
    workshops.set(row.workshop, workshop);
  }

  const summary = {
    studio,
    read: treatments.length,
    imported: kept.length,
    matched,
    offSheet,
    workshops: workshops.size,
    skipped,
  };
  if (!apply) return summary;
  if (!kept.length) throw httpError('אין בקובץ הגעות סדנה לייבוא');

  const now = new Date().toISOString();
  withTransaction(() => {
    for (const workshop of workshops.values()) {
      const dates = workshop.rows.map((row) => row.date).sort();
      const reportDate = dates[dates.length - 1];
      run(
        'INSERT INTO workshops (studio_id, number, type, target, created_at) VALUES (?, ?, ?, ?, ?)',
        studio,
        workshop.number,
        workshop.type,
        workshopTarget(workshop.rows.length),
        now,
      );
      const batch = run(
        `INSERT INTO report_batches
          (studio_id, workshop_number, month, report_date, created_at, started_at, finished_at, result_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        studio,
        workshop.number,
        reportDate.slice(0, 7),
        reportDate,
        now,
        now,
        now,
        now,
      );
      const batchId = Number(batch.lastInsertRowid);
      for (const row of workshop.rows) {
        run(
          `INSERT INTO report_rows
            (studio_id, workshop_number, batch_id, kind, patient_id, commitment_number, date, arrival_id, status, created_at)
           VALUES (?, ?, ?, 'real', ?, ?, ?, ?, 'confirmed', ?)`,
          studio,
          workshop.number,
          batchId,
          row.patient_id,
          row.commitment_number,
          row.date,
          row.arrival_id,
          now,
        );
      }
    }
    run(
      'INSERT INTO change_log (at, actor, studio_id, action, target, before, after) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      now,
      actor,
      studio,
      'import_reported_treatments',
      `${kept.length} טיפולים`,
      JSON.stringify(summary),
    );
  });
  return summary;
}

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const studio = arg('--studio');
  const file = arg('--file');
  const apply = process.argv.includes('--apply');
  if (!studio || !file) {
    console.error('Usage: node src/import-reported.js --studio beta --file path.xls [--apply]');
    process.exit(1);
  }
  const summary = importReportedTreatments(studio, fs.readFileSync(file), file, { apply, actor: 'import' });
  console.log(JSON.stringify(summary, null, 2));
}
