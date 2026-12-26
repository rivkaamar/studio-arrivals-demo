// After a commitment database is imported, the file's type is not trusted.
// The health-fund bot pulls these rows, reads the type on the health-fund site, and writes it back.
import { all, get, run } from './db.js';
import { isTreatmentType, normalizeId, parseType, typeLabel } from './logic.js';
import { STUDIOS } from './studios.js';

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function enqueueTypeCheck(studio, commitmentNumber) {
  const number = String(commitmentNumber || '').trim();
  if (!studio || !number) return;
  run(
    `INSERT INTO type_queue (studio_id, commitment_number, queued_at)
     VALUES (?, ?, ?)
     ON CONFLICT(studio_id, commitment_number) DO UPDATE SET queued_at = excluded.queued_at`,
    studio,
    number,
    new Date().toISOString(),
  );
}

export function dequeueTypeCheck(studio, commitmentNumber) {
  const number = String(commitmentNumber || '').trim();
  if (!studio || !number) return;
  run('DELETE FROM type_queue WHERE studio_id = ? AND commitment_number = ?', studio, number);
}

export function enqueueUntypedCommitments() {
  const rows = all(
    `SELECT studio_id, commitment_number FROM commitments
     WHERE type IS NULL OR type = ''`,
  );
  for (const row of rows) enqueueTypeCheck(row.studio_id, row.commitment_number);
}

export function pendingBotTypes() {
  enqueueUntypedCommitments();
  const studioName = Object.fromEntries(STUDIOS.map((studio) => [studio.id, studio.name]));
  return all(
    `SELECT q.studio_id, q.commitment_number, c.patient_id, c.commitment_month, p.name
     FROM type_queue q
     JOIN commitments c ON c.studio_id = q.studio_id AND c.commitment_number = q.commitment_number
     LEFT JOIN patients p ON p.studio_id = c.studio_id AND p.id_number = c.patient_id
     ORDER BY q.studio_id, q.commitment_number`,
  ).map((row) => ({
    studio: row.studio_id,
    studio_name: studioName[row.studio_id] || row.studio_id,
    ID: row.patient_id,
    Commitment: row.commitment_number,
    ClientName: row.name || '',
    commitment_month: row.commitment_month || '',
  }));
}

const MAX_TYPE_ERROR = 180;

function botTypeValue(body) {
  const raw = String(body.type || body['סוג התחייבות'] || body.error || body['הערה'] || '').trim();
  const parsed = parseType(raw);
  if (parsed) return parsed;
  return raw.slice(0, MAX_TYPE_ERROR);
}

export function applyBotType(body) {
  const studio = String(body.studio || '').trim();
  const commitmentNumber = String(body.Commitment || body.commitment_number || '').trim();
  const patientId = normalizeId(body.ID || body.id_number || '');
  const type = botTypeValue(body);
  if (!studio || !commitmentNumber) throw httpError('חסר סטודיו או מספר התחייבות');
  if (!type) throw httpError('חסר סוג התחייבות או שגיאת סיווג');
  const current = get(
    'SELECT commitment_number, patient_id, type FROM commitments WHERE studio_id = ? AND commitment_number = ?',
    studio,
    commitmentNumber,
  );
  if (!current) throw httpError('ההתחייבות לא נמצאה', 404);
  if (patientId && current.patient_id !== patientId) {
    throw httpError('תעודת הזהות לא מתאימה להתחייבות');
  }
  run('UPDATE commitments SET type = ? WHERE studio_id = ? AND commitment_number = ?', type, studio, commitmentNumber);
  dequeueTypeCheck(studio, commitmentNumber);
  run(
    'INSERT INTO change_log (at, actor, studio_id, action, target, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)',
    new Date().toISOString(),
    'bot',
    studio,
    'bot_commitment_type',
    commitmentNumber,
    JSON.stringify({ type: current.type || '' }),
    JSON.stringify({ type, type_label: typeLabel(type) }),
  );
  return {
    ok: true,
    studio,
    commitment_number: commitmentNumber,
    type,
    type_label: typeLabel(type),
    classified: isTreatmentType(type),
  };
}
