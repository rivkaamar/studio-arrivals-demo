// The monthly health-fund report, one workshop at a time.
// The rules are in logic.js; here they meet the database: the proposal, the approval,
// the bot's file, and the bot's result coming back.
import { all, get, run, withTransaction } from './db.js';
import { blockedDates } from './holidays.js';
import {
  FAILURE_GROUPS,
  FULL_WORKSHOP_MAX,
  FULL_WORKSHOP_MIN,
  TREATMENT_TYPES,
  checkWorkshopItems,
  monthOf,
  parseBotStatus,
  parseDateInput,
  proposeWorkshop,
  reportSnapshot,
  workshopBotRows,
} from './logic.js';
import { STUDIOS, studioRules } from './studios.js';
import { idForBot } from './checks.js';
import { computeSheet, httpError, loadRaw } from './sheet.js';

// Today in Israel, as yyyy-mm-dd.
export function israelDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function requireWorkshopStudio(studio) {
  if (!studioRules(studio)?.workshopReport) {
    throw httpError('הדיווח לפי סדנאות הוא לסטודיו בטא ולסטודיו גמא בלבד');
  }
}

function requireReportDate(value) {
  const date = value ? parseDateInput(value) : israelDate();
  if (!date) throw httpError('יום הדיווח לא תקין. לדוגמה 28/12/2026');
  if (date > israelDate()) throw httpError('יום הדיווח לא יכול להיות בעתיד: קופת חולים לא מקבלת תאריך עתידי');
  return date;
}

function requireType(value) {
  const type = String(value || '');
  if (!TREATMENT_TYPES[type]) throw httpError('סוג הסדנה צריך להיות דיאטנית, ילדים או גיל שלישי');
  return type;
}

function requireWorkshopNumber(value) {
  const number = String(value ?? '').trim();
  if (!/^\d{1,9}$/.test(number)) throw httpError('מספר הסדנה צריך להיות מספר, כמו באתר של קופת חולים');
  return number;
}

function requireTarget(value) {
  const target = Number(value);
  if (!Number.isInteger(target) || target < 1 || target > FULL_WORKSHOP_MAX) {
    throw httpError(`היעד צריך להיות מספר בין 1 ל-${FULL_WORKSHOP_MAX}`);
  }
  return target;
}


// Everything the rules need for one studio and report day.
function context(studio, reportDate) {
  const raw = loadRaw(studio);
  const computed = computeSheet(raw);
  const names = new Map(raw.patients.map((patient) => [patient.id_number, patient.name]));
  const commitments = computed.commitments.map((item) => ({ ...item, patient_name: names.get(item.patient_id) || '' }));
  const month = monthOf(reportDate);
  return {
    month,
    reportDate,
    arrivals: computed.arrivals,
    commitments,
    holidays: blockedDates(month),
    names,
  };
}

function workshopCounts(studio, number) {
  const rows = all(
    'SELECT kind, COUNT(*) AS count FROM report_rows WHERE studio_id = ? AND workshop_number = ? GROUP BY kind',
    studio,
    number,
  );
  const count = (kind) => Number(rows.find((row) => row.kind === kind)?.count || 0);
  return { real: count('real') };
}

function workshopRow(studio, number) {
  return get('SELECT number, type, target, created_at FROM workshops WHERE studio_id = ? AND number = ?', studio, number);
}

function describeWorkshop(studio, row) {
  const counts = workshopCounts(studio, row.number);
  const total = counts.real;
  const batches = all(
    `SELECT b.id, b.month, b.report_date, b.created_at, b.result_at, b.started_at, b.finished_at,
            SUM(r.kind = 'real') AS real,
            SUM(r.status = 'confirmed') AS confirmed
     FROM report_batches b LEFT JOIN report_rows r ON r.batch_id = b.id
     WHERE b.studio_id = ? AND b.workshop_number = ?
     GROUP BY b.id ORDER BY b.id`,
    studio,
    row.number,
  ).map((batch) => ({
    ...batch,
    real: Number(batch.real || 0),
    confirmed: Number(batch.confirmed || 0),
  }));
  return {
    number: row.number,
    type: row.type,
    type_label: TREATMENT_TYPES[row.type],
    target: row.target,
    created_at: row.created_at,
    ...counts,
    total,
    full: total >= FULL_WORKSHOP_MIN,
    batches,
  };
}

export function listWorkshops(studio) {
  requireWorkshopStudio(studio);
  return all('SELECT number, type, target, created_at FROM workshops WHERE studio_id = ? ORDER BY created_at DESC', studio)
    .map((row) => describeWorkshop(studio, row));
}

export function workshopInfo(studio, numberInput) {
  requireWorkshopStudio(studio);
  const number = requireWorkshopNumber(numberInput);
  const row = workshopRow(studio, number);
  return row ? describeWorkshop(studio, row) : null;
}

// Per type, before the month's first workshop.
export function snapshot(studio, query = {}) {
  requireWorkshopStudio(studio);
  const reportDate = requireReportDate(query.report_date);
  const ctx = context(studio, reportDate);
  const size = query.size ? requireTarget(query.size) : 96;
  return {
    month: ctx.month,
    report_date: reportDate,
    holidays: ctx.holidays,
    types: reportSnapshot({ ...ctx, workshopSize: size }),
    open_workshops: listWorkshops(studio).filter((workshop) => !workshop.full),
  };
}

function workshopInput(studio, body) {
  const number = requireWorkshopNumber(body.number);
  const existing = workshopRow(studio, number);
  const type = existing ? existing.type : requireType(body.type);
  if (existing && body.type && body.type !== existing.type) {
    throw httpError(`סדנה ${number} היא סדנת ${TREATMENT_TYPES[existing.type]}`);
  }
  const target = requireTarget(body.target ?? existing?.target);
  return { number, type, target, existing };
}

export function propose(studio, body) {
  requireWorkshopStudio(studio);
  const { number, type, target, existing } = workshopInput(studio, body);
  const reportDate = requireReportDate(body.report_date);
  const ctx = context(studio, reportDate);
  const workshop = workshopCounts(studio, number);
  const proposal = proposeWorkshop({ ...ctx, type, target, workshop });
  return {
    ...proposal,
    number,
    type_label: TREATMENT_TYPES[type],
    existing: existing ? describeWorkshop(studio, existing) : null,
    holidays: ctx.holidays,
  };
}

// The manager approves: the real arrivals are marked reported in this workshop,
// and a batch is made for the bot's file. Everything is checked again here.
export function approve(studio, body, actor) {
  requireWorkshopStudio(studio);
  const { number, type, target, existing } = workshopInput(studio, body);
  const reportDate = requireReportDate(body.report_date);
  const ctx = context(studio, reportDate);
  const workshop = workshopCounts(studio, number);
  const items = {
    real: Array.isArray(body.real) ? body.real : [],
  };
  if (!items.real.length) throw httpError('אין מה לאשר');
  const problems = checkWorkshopItems({ ...ctx, type, workshop, items });
  if (problems.length) throw httpError(problems.slice(0, 5).join(' · '));
  const arrivalById = new Map(ctx.arrivals.map((arrival) => [Number(arrival.id), arrival]));
  const now = new Date().toISOString();
  return withTransaction(() => {
    if (existing) {
      run('UPDATE workshops SET target = ? WHERE studio_id = ? AND number = ?', target, studio, number);
    } else {
      run('INSERT INTO workshops (studio_id, number, type, target, created_at) VALUES (?, ?, ?, ?, ?)', studio, number, type, target, now);
    }
    const batch = run(
      'INSERT INTO report_batches (studio_id, workshop_number, month, report_date, created_at) VALUES (?, ?, ?, ?, ?)',
      studio,
      number,
      ctx.month,
      reportDate,
      now,
    );
    const batchId = Number(batch.lastInsertRowid);
    const insert = (kind, patientId, commitmentNumber, date, arrivalId) => run(
      `INSERT INTO report_rows (studio_id, workshop_number, batch_id, kind, patient_id, commitment_number, date, arrival_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      studio,
      number,
      batchId,
      kind,
      patientId,
      commitmentNumber,
      date,
      arrivalId,
      now,
    );
    for (const item of items.real) {
      const arrival = arrivalById.get(Number(item.arrival_id));
      insert('real', arrival.id_number, arrival.commitment_number, arrival.date, arrival.id);
    }
    run(
      'INSERT INTO change_log (at, actor, studio_id, action, target, before, after) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      now,
      actor || '',
      studio,
      'approve_workshop',
      number,
      JSON.stringify({ batch: batchId, real: items.real.length, report_date: reportDate }),
    );
    return { batch_id: batchId, workshop: describeWorkshop(studio, workshopRow(studio, number)) };
  });
}

function batchRow(studio, id) {
  const batch = get('SELECT * FROM report_batches WHERE studio_id = ? AND id = ?', studio, Number(id));
  if (!batch) throw httpError('האישור הזה לא נמצא', 404);
  return batch;
}

// The rows of one batch, as the bot's file wants them.
export function batchBotRows(studio, id, { onlyWaiting = false } = {}) {
  requireWorkshopStudio(studio);
  const batch = batchRow(studio, id);
  const names = new Map(all('SELECT id_number, name FROM patients WHERE studio_id = ?', studio).map((row) => [row.id_number, row.name]));
  const rows = all(
    `SELECT patient_id, commitment_number, date FROM report_rows WHERE studio_id = ? AND batch_id = ?${onlyWaiting ? " AND status = 'sent'" : ''}`,
    studio,
    batch.id,
  ).map((row) => ({ ...row, name: names.get(row.patient_id) || '' }));
  return { batch, rows: workshopBotRows(rows) };
}

// Takes back an approval the bot has not run yet: its real arrivals are unreported again.
export function cancelBatch(studio, id, actor) {
  requireWorkshopStudio(studio);
  const batch = batchRow(studio, id);
  if (batch.result_at) throw httpError('הבוט כבר החזיר תוצאה לאישור הזה. אי אפשר לבטל אותו');
  return withTransaction(() => {
    const removed = run('DELETE FROM report_rows WHERE studio_id = ? AND batch_id = ?', studio, batch.id);
    run('DELETE FROM report_batches WHERE id = ?', batch.id);
    const left = get('SELECT COUNT(*) AS count FROM report_rows WHERE studio_id = ? AND workshop_number = ?', studio, batch.workshop_number);
    if (!Number(left.count)) run('DELETE FROM workshops WHERE studio_id = ? AND number = ?', studio, batch.workshop_number);
    run(
      'INSERT INTO change_log (at, actor, studio_id, action, target, before, after) VALUES (?, ?, ?, ?, ?, ?, NULL)',
      new Date().toISOString(),
      actor || '',
      studio,
      'cancel_workshop_batch',
      batch.workshop_number,
      JSON.stringify({ batch: batch.id, rows: Number(removed.changes) }),
    );
    return { removed: Number(removed.changes) };
  });
}

// Every row approved for the report, for the manager to review.
export function reportedRows(studio) {
  requireWorkshopStudio(studio);
  return all(
    `SELECT r.id, r.workshop_number, r.batch_id, r.kind, r.patient_id, p.name AS patient_name,
            r.commitment_number, r.date, r.status, r.correction, b.month, b.report_date,
            (b.result_at IS NULL AND b.started_at IS NULL AND r.status = 'sent') AS removable
     FROM report_rows r
     JOIN report_batches b ON b.id = r.batch_id
     LEFT JOIN patients p ON p.studio_id = r.studio_id AND p.id_number = r.patient_id
     WHERE r.studio_id = ? ORDER BY r.batch_id DESC, r.kind DESC, r.date, r.id`,
    studio,
  ).map((row) => ({ ...row, removable: false }));
}

const BLOCK_BY_GROUP = { used: 'used', cancelled: 'cancelled', expired: 'expired' };

/**
 * The bot's result file comes back. A date that went in is confirmed. A date that
 * failed goes back to "not reported".
 * Failures come back grouped by reason, and a commitment the health fund calls used up, cancelled or
 * expired is not offered again.
 */
export function importBotResult(studio, fileRows, actor, { batchId = null, finish = true } = {}) {
  requireWorkshopStudio(studio);
  const names = new Map(all('SELECT id_number, name FROM patients WHERE studio_id = ?', studio).map((row) => [row.id_number, row.name]));
  const summary = { confirmed: 0, failed_real: 0, pending_rows: 0, unmatched: 0 };
  const groups = new Map();
  const batches = new Set();
  const now = new Date().toISOString();
  withTransaction(() => {
    for (const fileRow of fileRows) {
      const status = parseBotStatus(fileRow.status, fileRow.dates.length);
      if (status.state === 'pending') {
        summary.pending_rows += 1;
        continue;
      }
      const okCount = status.state === 'done' ? status.inserted : 0;
      fileRow.dates.forEach((date, index) => {
        const params = [studio, fileRow.commitment_number, date];
        let sql = "SELECT id, kind, batch_id FROM report_rows WHERE studio_id = ? AND commitment_number = ? AND date = ? AND status = 'sent'";
        if (batchId != null) {
          sql += ' AND batch_id = ?';
          params.push(Number(batchId));
        } else if (fileRow.workshop) {
          sql += ' AND workshop_number = ?';
          params.push(fileRow.workshop);
        }
        const match = get(`${sql} ORDER BY id DESC LIMIT 1`, ...params);
        if (!match) {
          summary.unmatched += 1;
          return;
        }
        batches.add(match.batch_id);
        if (index < okCount) {
          run("UPDATE report_rows SET status = 'confirmed' WHERE id = ?", match.id);
          summary.confirmed += 1;
          return;
        }
        run('DELETE FROM report_rows WHERE id = ?', match.id);
        summary.failed_real += 1;
      });
      if (okCount >= fileRow.dates.length) continue;
      const group = status.state === 'failed' ? status.group : 'other';
      const reason = status.state === 'failed' ? status.reason : `הוזנו רק ${okCount} מתוך ${fileRow.dates.length} תאריכים`;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({
        id_number: fileRow.id_number,
        name: names.get(fileRow.id_number) || fileRow.name || '',
        commitment_number: fileRow.commitment_number,
        workshop: fileRow.workshop,
        reason,
        dates: fileRow.dates.slice(okCount),
      });
      if (BLOCK_BY_GROUP[group]) {
        run(
          'UPDATE commitments SET report_block = ? WHERE studio_id = ? AND commitment_number = ?',
          BLOCK_BY_GROUP[group],
          studio,
          fileRow.commitment_number,
        );
      }
    }
    for (const id of batches) {
      run('UPDATE report_batches SET result_at = COALESCE(result_at, ?) WHERE id = ?', now, id);
      if (finish) run('UPDATE report_batches SET finished_at = COALESCE(finished_at, ?) WHERE id = ?', now, id);
    }
    run(
      'INSERT INTO change_log (at, actor, studio_id, action, target, before, after) VALUES (?, ?, ?, ?, ?, NULL, ?)',
      now,
      actor || '',
      studio,
      'import_bot_result',
      [...batches].join(','),
      JSON.stringify(summary),
    );
  });
  return {
    ...summary,
    failures: Object.keys(FAILURE_GROUPS)
      .filter((group) => groups.has(group))
      .map((group) => ({ group, label: FAILURE_GROUPS[group], rows: groups.get(group) })),
  };
}

// Commitments the health fund refused, so the manager can see them and free one she fixed.
export function blockedCommitments(studio) {
  requireWorkshopStudio(studio);
  return all(
    `SELECT c.commitment_number, c.patient_id, p.name AS patient_name, c.type, c.commitment_month, c.report_block
     FROM commitments c LEFT JOIN patients p ON p.studio_id = c.studio_id AND p.id_number = c.patient_id
     WHERE c.studio_id = ? AND c.report_block != '' ORDER BY c.report_block, c.commitment_number`,
    studio,
  );
}

export function unblockCommitment(studio, number) {
  requireWorkshopStudio(studio);
  const result = run("UPDATE commitments SET report_block = '' WHERE studio_id = ? AND commitment_number = ?", studio, String(number));
  if (!Number(result.changes)) throw httpError('ההתחייבות לא נמצאה', 404);
}

// ---- The bot pulls its work from here (no files) ----
// The bot uses the bot key the manager makes in the app. It asks for the approved workshops
// still waiting, reports each row's AutomationStatus as soon as it has it, and says when it is done.

function botBatch(batch) {
  // Only dates still waiting: a batch the bot stopped in the middle goes on from where it stopped.
  const { rows } = batchBotRows(batch.studio_id, batch.id, { onlyWaiting: true });
  const workshop = describeWorkshop(batch.studio_id, workshopRow(batch.studio_id, batch.workshop_number));
  const inBatch = rows.reduce((sum, row) => sum + row.dates.filter(Boolean).length, 0);
  return {
    id: batch.id,
    studio: batch.studio_id,
    studio_name: studioRules(batch.studio_id)?.name || batch.studio_id,
    workshop: batch.workshop_number,
    type: workshop.type,
    type_label: workshop.type_label,
    month: batch.month,
    report_date: batch.report_date,
    started_at: batch.started_at,
    // What the workshop held before this batch, and whether it is full with it.
    // The bot always reports these in "דיווח יומי", without billing.
    prior_in_workshop: Math.max(0, workshop.total - inBatch),
    full: workshop.full,
    mode: 'daily',
    rows: rows.map((row) => ({
      ID: idForBot(batch.studio_id, row.id_number),
      Commitment: row.commitment_number,
      Workshop: batch.workshop_number,
      dates: row.dates.filter(Boolean),
      ClientName: row.name,
    })),
  };
}

function botBatchRow(id) {
  const batch = get('SELECT * FROM report_batches WHERE id = ?', Number(id));
  if (!batch) throw httpError('האישור הזה לא נמצא', 404);
  return batch;
}

export function pendingBotBatches() {
  const studios = STUDIOS.filter((studio) => studio.workshopReport).map((studio) => studio.id);
  if (!studios.length) return [];
  return all(
    `SELECT * FROM report_batches
     WHERE finished_at IS NULL AND studio_id IN (${studios.map(() => '?').join(',')})
       AND EXISTS (SELECT 1 FROM report_rows r WHERE r.batch_id = report_batches.id AND r.status = 'sent')
     ORDER BY id`,
    ...studios,
  ).map(botBatch);
}

export function startBotBatch(id) {
  const batch = botBatchRow(id);
  run('UPDATE report_batches SET started_at = ?, result_at = COALESCE(result_at, ?) WHERE id = ?', new Date().toISOString(), new Date().toISOString(), batch.id);
  return botBatch(botBatchRow(id));
}

// One row's result, as the bot writes it in AutomationStatus.
export function botRowResult(id, body) {
  const batch = botBatchRow(id);
  const commitment = String(body.commitment ?? body.Commitment ?? '').trim();
  if (!commitment) throw httpError('חסר מספר התחייבות');
  const status = String(body.status ?? body.AutomationStatus ?? '');
  const sent = all(
    "SELECT date FROM report_rows WHERE batch_id = ? AND commitment_number = ? ORDER BY date",
    batch.id,
    commitment,
  ).map((row) => row.date);
  const dates = Array.isArray(body.dates) && body.dates.length ? body.dates.map(String) : sent;
  return importBotResult(
    batch.studio_id,
    [{ id_number: String(body.id ?? body.ID ?? ''), commitment_number: commitment, workshop: batch.workshop_number, name: '', dates, status }],
    'bot',
    { batchId: batch.id, finish: false },
  );
}

export function finishBotBatch(id) {
  const batch = botBatchRow(id);
  const now = new Date().toISOString();
  run('UPDATE report_batches SET finished_at = ?, result_at = COALESCE(result_at, ?) WHERE id = ?', now, now, batch.id);
  const left = get("SELECT COUNT(*) AS count FROM report_rows WHERE batch_id = ? AND status = 'sent'", batch.id);
  return { id: batch.id, not_reported: Number(left.count) };
}
