import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, test, after, before } from 'node:test';
import * as XLSX from 'xlsx';
import { readHmoReport } from './excel.js';

const dbFile = path.join(os.tmpdir(), `studio-arrivals-${process.pid}.db`);
process.env.STUDIO_DB = dbFile;

const { createApp } = await import('./index.js');

let server;
let base;

before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dbFile, { force: true });
});

async function login(username) {
  const response = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: username }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  return body.token;
}

function auth(token, extra = {}) {
  return { ...extra, Authorization: `Bearer ${token}` };
}

describe('studio api', { concurrency: false }, () => {
test('sample November arrivals fill the oldest open commitment first', async () => {
  const token = await login('alpha');
  const response = await fetch(`${base}/api/state`, { headers: auth(token) });
  const state = await response.json();
  const november = state.arrivals.filter((arrival) => arrival.date.startsWith('2026-11'));
  const ronit = november.filter((arrival) => arrival.id_number === '012345678');
  assert.deepEqual(
    ronit.map((arrival) => [arrival.date, arrival.commitment_number, arrival.visit_number, arrival.status]),
    [
      ['2026-11-02', 'C-1001', 10, 'last'],
      ['2026-11-09', 'C-1002', 1, 'ok'],
      ['2026-11-16', 'C-1002', 2, 'ok'],
    ],
  );
  const michal = november.filter((arrival) => arrival.name === 'מיכל לוי');
  assert.equal(michal[0].treatment_label, 'ילדים');
  assert.equal(michal[1].status, 'last');
  assert.equal(michal[2].treatment_label, 'גיל שלישי');
  assert.equal(michal[2].commitment_number, 'C-2002');
  assert.equal(november.find((arrival) => arrival.date === '2026-11-05').status, 'no_commitment');
  assert.equal(november.find((arrival) => arrival.date === '2026-11-06').status, 'unknown_name');
  const tamar = state.commitments.find((item) => item.commitment_number === 'C-7001');
  const orit = state.commitments.find((item) => item.commitment_number === 'C-6001');
  assert.equal(tamar.commitment_status, 'overflow');
  assert.equal(orit.commitment_status, 'full');
  assert.ok(state.months.includes('2026-10'));
  assert.ok(state.months.includes('2026-11'));
  assert.ok(state.months.includes('2026-12'));
});

test('reported the health fund treatments are imported, and gymnastics rows are left out', async () => {
  const { run, get } = await import('./db.js');
  const { importReportedTreatments } = await import('./import-reported.js');
  run(
    "INSERT INTO patients (studio_id, id_number, name, phone) VALUES ('gamma', '058632092', 'נועה לוי', '')",
  );
  run(
    `INSERT INTO commitments
      (studio_id, commitment_number, patient_id, type, commitment_month, valid_from, valid_until, prior_arrivals)
     VALUES ('gamma', 'IMP-9001', '058632092', 'dietitian', '2026-10', '2026-10', '2026-11', 2)`,
  );
  run(
    "INSERT INTO arrivals (studio_id, date, patient_id, patient_name, created_at) VALUES ('gamma', '2026-11-02', '058632092', 'נועה לוי', '2026-11-02')",
  );
  const sheet = [
    ['מספר זהות', 'התחייבות', 'תאריך הטיפול', 'שם מלא', 'טיפול', 'מספר סדנא'],
    ['05863209', 'IMP-9001', '02/11/2026', 'נועה לוי', 'סדנא לירידת משקל-דיאטנית 10 מ\'', '22459'],
    ['05863209', 'IMP-9001', '03/11/2026', 'נועה לוי', 'סדנא לירידת משקל-דיאטנית 10 מ\'', '22459'],
    ['05863209', 'IMP-9001', '04/11/2026', 'נועה לוי', 'התעמלות', '19696'],
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(sheet), 'Sheet1');
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const preview = importReportedTreatments('gamma', bytes, 'reported.xlsx');
  assert.equal(preview.imported, 2);
  assert.equal(preview.matched, 1);
  assert.equal(preview.offSheet, 1);
  assert.equal(preview.skipped.fitness, 1);
  assert.equal(get("SELECT COUNT(*) AS n FROM report_rows WHERE studio_id = 'gamma'").n, 0);

  const saved = importReportedTreatments('gamma', bytes, 'reported.xlsx', { apply: true, actor: 'manager' });
  assert.equal(saved.imported, 2);
  assert.equal(get("SELECT prior_arrivals FROM commitments WHERE studio_id = 'gamma' AND commitment_number = 'IMP-9001'").prior_arrivals, 2);
  assert.equal(get("SELECT COUNT(*) AS n FROM arrivals WHERE studio_id = 'gamma' AND patient_id = '058632092'").n, 1);

  const manager = await login('manager');
  const history = await (await fetch(`${base}/api/history?commitment=IMP-9001`, {
    headers: auth(manager, { 'X-Studio': 'gamma' }),
  })).json();
  const reported = history.rows.filter((row) => row.commitment_number === 'IMP-9001');
  assert.equal(reported.length, 2);
  assert.ok(reported.every((row) => row.report_status === 'confirmed' && row.workshop_number === '22459'));
  assert.ok(reported.some((row) => row.date === '2026-11-02' && row.in_sheet));
  assert.ok(reported.some((row) => row.date === '2026-11-03' && row.status === 'off_sheet' && row.status_label === 'לא בגיליון'));
  assert.ok(!history.rows.some((row) => row.workshop_number === '19696'));

  assert.throws(
    () => importReportedTreatments('gamma', bytes, 'reported.xlsx', { apply: true }),
    /כבר יש דיווחי סדנה/,
  );

  run("DELETE FROM report_rows WHERE studio_id = 'gamma' AND commitment_number = 'IMP-9001'");
  run("DELETE FROM report_batches WHERE studio_id = 'gamma' AND workshop_number = '22459'");
  run("DELETE FROM workshops WHERE studio_id = 'gamma' AND number = '22459'");
  run("DELETE FROM arrivals WHERE studio_id = 'gamma' AND patient_id = '058632092'");
  run("DELETE FROM commitments WHERE studio_id = 'gamma' AND commitment_number = 'IMP-9001'");
  run("DELETE FROM patients WHERE studio_id = 'gamma' AND id_number = '058632092'");
  run("DELETE FROM change_log WHERE studio_id = 'gamma' AND action = 'import_reported_treatments'");
});

test('the manager sees review flags, and a secretary does not', async () => {
  const secretary = await login('alpha');
  const secretaryState = await (await fetch(`${base}/api/state`, { headers: auth(secretary) })).json();
  assert.equal(secretaryState.review, undefined);
  assert.ok(secretaryState.arrivals.length);
  assert.ok(secretaryState.arrivals.every((row) => row.review_label == null && row.flags == null));
  assert.ok(secretaryState.patients.every((row) => row.review_label == null && row.flags == null));
  assert.ok(secretaryState.commitments.every((row) => row.review_label == null && row.flags == null));
  assert.equal(secretaryState.arrivals.find((arrival) => arrival.date === '2026-11-06').status, 'unknown_name');

  const manager = await login('manager');
  const managerState = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'alpha' }) })).json();
  assert.ok(Array.isArray(managerState.review));
  assert.ok(managerState.review.length);
  assert.ok(managerState.arrivals.some((row) => row.review_label));
});

test('the manager sees the studio history, and a secretary cannot', async () => {
  const secretary = await login('alpha');
  const blocked = await fetch(`${base}/api/history`, { headers: auth(secretary) });
  assert.equal(blocked.status, 403);
  const blockedExport = await fetch(`${base}/api/history/export`, { headers: auth(secretary) });
  assert.equal(blockedExport.status, 403);

  const manager = await login('manager');
  const history = await (await fetch(`${base}/api/history`, { headers: auth(manager, { 'X-Studio': 'alpha' }) })).json();
  assert.ok(history.rows.length >= 16);
  assert.ok(history.months.includes('2026-10'));
  assert.ok(history.months.includes('2026-11'));
  const ronit = history.rows.filter((row) => row.id_number === '012345678');
  assert.ok(ronit.some((row) => row.commitment_number === 'C-1001' && row.date === '2026-11-02'));
  const byId = await (await fetch(`${base}/api/history?id_number=012345678`, { headers: auth(manager, { 'X-Studio': 'alpha' }) })).json();
  assert.ok(byId.rows.every((row) => row.id_number === '012345678'));
  const byCommitment = await (await fetch(`${base}/api/history?commitment=C-1001`, { headers: auth(manager, { 'X-Studio': 'alpha' }) })).json();
  assert.ok(byCommitment.rows.length >= 1);
  assert.ok(byCommitment.rows.every((row) => row.commitment_number === 'C-1001'));

  const file = await fetch(`${base}/api/history/export?month=2026-11`, { headers: auth(manager, { 'X-Studio': 'alpha' }) });
  assert.equal(file.status, 200);
  const book = XLSX.read(Buffer.from(await file.arrayBuffer()));
  const exported = XLSX.utils.sheet_to_json(book.Sheets['היסטוריה']);
  assert.ok(exported.some((row) => row['שם'] === 'רונית אברהם' && row['מספר התחייבות'] === 'C-1001'));
});

test('a secretary can record an arrival but cannot change patients', async () => {
  const token = await login('alpha');
  const created = await fetch(`${base}/api/arrivals`, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ date: '25/11/2026', patient_name: 'נועה פרץ' }),
  });
  assert.equal(created.status, 201);
  const state = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  const visit = state.arrivals.find((arrival) => arrival.date === '2026-11-25');
  assert.equal(visit.commitment_number, 'C-5001');
  assert.equal(visit.visit_number, 2);
  assert.equal(visit.id_number, '067890123');

  const blocked = await fetch(`${base}/api/patients`, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id_number: '111111111', name: 'חדשה', phone: '' }),
  });
  assert.equal(blocked.status, 403);
});

test('two secretaries can keep separate rows in the same month', async () => {
  const token = await login('alpha');
  const later = await fetch(`${base}/api/arrivals`, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ date: '28/11/2026', patient_name: 'נועה פרץ', sheet_row: 30 }),
  });
  const laterBody = await later.json();
  assert.equal(later.status, 201);
  assert.equal(laterBody.sheet_row, 30);

  const taken = await fetch(`${base}/api/arrivals`, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ date: '27/11/2026', patient_name: 'שרה ביטון', sheet_row: 30 }),
  });
  const takenBody = await taken.json();
  assert.equal(taken.status, 409);
  assert.match(takenBody.error, /כבר נשמרה/);

  const before = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  const maxRow = Math.max(...before.arrivals
    .filter((arrival) => arrival.date.startsWith('2026-11'))
    .map((arrival) => arrival.sheet_row));
  const appended = await fetch(`${base}/api/arrivals`, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ date: '26/11/2026', patient_name: 'שרה ביטון' }),
  });
  const appendedBody = await appended.json();
  assert.equal(appended.status, 201);
  assert.equal(appendedBody.sheet_row, maxRow + 1);
  assert.ok(appendedBody.sheet_row > 30);

  const state = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  const november = state.arrivals.filter((arrival) => arrival.date.startsWith('2026-11'));
  assert.equal(november.find((arrival) => arrival.id === laterBody.id).sheet_row, 30);
  assert.equal(november.some((arrival) => arrival.sheet_row === 29), false);
  assert.equal(new Set(november.map((arrival) => arrival.sheet_row)).size, november.length);
});

test('commitments import adds a new patient from the same row and reads חודש פתיחה', async () => {
  const token = await login('manager');
  const csv = Buffer.from(
    [
      'שם,ת"ז,טלפון,מספר התחייבות,סוג התחייבות,חודש פתיחה,הגעות קודמות',
      'חנה חדשה,011122233,050-1231234,C-9001,דיאטנית,12/2026,0',
      'לא תקינה,022233344,050-0000000,C-9002,משהו אחר,12/2026,0',
    ].join('\n'),
    'utf8',
  );
  const form = new FormData();
  form.set('file', new File([csv], 'commitments.csv', { type: 'text/csv' }));
  const response = await fetch(`${base}/api/commitments/import`, { method: 'POST', headers: auth(token), body: form });
  const summary = await response.json();
  assert.equal(response.status, 200);
  assert.equal(summary.inserted, 1);
  assert.equal(summary.patients_added, 1);
  assert.equal(summary.errors.length, 1);

  const state = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  const hana = state.patients.find((patient) => patient.id_number === '011122233');
  assert.equal(hana?.name, 'חנה חדשה');
  assert.equal(hana?.phone, '050-1231234');
  const commitment = state.commitments.find((row) => row.commitment_number === 'C-9001');
  assert.equal(commitment?.commitment_month, '2026-12');
  // The rejected row must not leave its patient behind.
  assert.equal(state.patients.some((patient) => patient.id_number === '022233344'), false);
});

test('manager import keeps a leading zero and the monthly file uses Date1 onward', async () => {
  const token = await login('manager');
  const csv = Buffer.from('שם,ת.ז,טלפון\nליאור חדשה,090123456,050-9998877\nבלי תעודה,,050\n', 'utf8');
  const form = new FormData();
  form.set('file', new File([csv], 'patients.csv', { type: 'text/csv' }));
  const imported = await fetch(`${base}/api/patients/import`, {
    method: 'POST',
    headers: auth(token),
    body: form,
  });
  const summary = await imported.json();
  assert.equal(imported.status, 200);
  assert.equal(summary.inserted, 1);
  assert.equal(summary.errors.length, 1);

  const state = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  assert.ok(state.patients.some((patient) => patient.id_number === '090123456'));

  const exported = await fetch(`${base}/api/export?month=2026-11`, { headers: auth(token) });
  const bytes = Buffer.from(await exported.arrayBuffer());
  const workbook = XLSX.read(bytes);
  assert.equal(workbook.SheetNames[0], 'בוט');
  const sheet = workbook.Sheets['בוט'];
  assert.equal(sheet.A1.v, 'ID');
  assert.equal(sheet.B1.v, 'Commitment');
  assert.equal(sheet.C1.v, 'Workshop');
  assert.equal(sheet.D1.v, 'Date1');
  assert.equal(sheet.M1.v, 'Date10');
  assert.equal(sheet.N1.v, 'AutomationStatus');
  assert.equal(sheet.O1.v, 'ClientName');
  const report = readHmoReport(bytes, 'report.xlsx');
  const next = report.find((row) => row.commitment_number === 'C-1002');
  const first = report.find((row) => row.commitment_number === 'C-1001');
  assert.deepEqual(first.dates, ['2026-11-02']);
  assert.equal(report.some((row) => row.person_name === 'יעל כהן'), false);
  assert.equal(report.some((row) => row.person_name === 'ענת לא ברשימה'), false);
  assert.equal(next.id_number, '012345678');
  assert.equal(next.person_name, 'רונית אברהם');
  assert.deepEqual(next.dates, ['2026-11-09', '2026-11-16']);
  const tamar = report.find((row) => row.commitment_number === 'C-7001');
  assert.deepEqual(tamar.dates, ['2026-11-12']);
  const grid = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  assert.equal(grid.find((row) => row.Commitment === 'C-1002').Workshop, 22200);
  assert.equal(grid.find((row) => row.Commitment === 'C-1002').AutomationStatus, '');

  const absent = await fetch(
    `${base}/api/absentees?month=2026-11&from=2026-11-21&to=2026-11-30`,
    { headers: auth(token) },
  );
  const absence = await absent.json();
  assert.equal(absent.status, 200);
  assert.ok(absence.rows.some((row) => row.name === 'רונית אברהם'));
  assert.equal(absence.rows.some((row) => row.name === 'נועה פרץ'), false);
  assert.equal(absence.rows.some((row) => row.name === 'שרה ביטון'), false);

  const range = 'month=2026-11&from=2026-11-01&to=2026-11-20';
  const came = await fetch(`${base}/api/attendees?${range}`, { headers: auth(token) });
  assert.equal(came.status, 200);
  const attendance = await came.json();
  assert.equal(attendance.rows.find((row) => row.name === 'רונית אברהם').arrivals_in_range, 3);
  const file = await fetch(`${base}/api/attendees/export?${range}`, { headers: auth(token) });
  assert.equal(file.status, 200);
  const book = XLSX.read(Buffer.from(await file.arrayBuffer()));
  assert.ok(XLSX.utils.sheet_to_json(book.Sheets.Attendees).some((row) => row['שם'] === 'רונית אברהם'));
});

test('the owner board matches a the health fund report to opened commitments', async () => {
  const secretary = await login('alpha');
  const blocked = await fetch(`${base}/api/owner/studios`, { headers: auth(secretary) });
  assert.equal(blocked.status, 403);

  const sheet = XLSX.utils.aoa_to_sheet([
    ['ID', 'Commitment', 'Workshop', 'Date1', 'Date2', 'Date10', 'ClientName'],
    ['211744578', '1228819573', '22200', 46280, '', '', 'הודיה חקקאין'],
    ['206207961', '129617405', '22200', 46303, 46320, '', 'חיה פרידמן'],
  ]);
  sheet.D2.t = 'n';
  sheet.D3.t = 'n';
  sheet.E3.t = 'n';
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'בוט');
  const report = readHmoReport(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), 'report.xlsx');
  assert.equal(report.length, 2);
  assert.equal(report.find((row) => row.commitment_number === '1228819573').dates[0], '2026-09-15');
  assert.deepEqual(report.find((row) => row.commitment_number === '129617405').dates, ['2026-10-08', '2026-10-25']);

  const token = await login('owner');
  const studios = await (await fetch(`${base}/api/owner/studios`, { headers: auth(token) })).json();
  assert.deepEqual(studios.map((studio) => studio.name), ['סטודיו אלפא', 'סטודיו בטא', 'סטודיו גמא']);

  const form = new FormData();
  form.set('file', new File([XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })], 'report.xlsx'));
  const uploaded = await fetch(`${base}/api/owner/studios/alpha/report`, {
    method: 'POST',
    headers: auth(token),
    body: form,
  });
  const uploadBody = await uploaded.json();
  assert.equal(uploaded.status, 200);
  assert.equal(uploadBody.imported, 2);
  assert.equal(uploadBody.withDates, 2);

  const csv = Buffer.from('שם,ת.ז,טלפון,מספר התחייבות,סוג התחייבות,התחייבות מחודש\nהודיה חקקאין,211744578,050,1228819573,דיאטנית,09/2026\n', 'utf8');
  const commitments = new FormData();
  commitments.set('file', new File([csv], 'commitments.csv', { type: 'text/csv' }));
  const imported = await fetch(`${base}/api/owner/studios/alpha/commitments`, {
    method: 'POST',
    headers: auth(token),
    body: commitments,
  });
  assert.equal(imported.status, 200);

  const board = await (await fetch(`${base}/api/owner/studios/alpha?year=2026`, { headers: auth(token) })).json();
  const opened = board.groups.find((group) => group.month === '2026-09').opened.find((row) => row.commitment_number === '1228819573');
  assert.equal(opened.patient_name, 'הודיה חקקאין');
  assert.equal(opened.reported, 1);
  assert.equal(opened.in_report, true);
  const only = board.groups.find((group) => group.month === '2026-10').reportedOnly[0];
  assert.equal(only.commitment_number, '129617405');
  assert.equal(only.reported, 2);
  assert.equal(board.registry.find((row) => row.patient_id === '211744578').eligible, 'לא');

  const registry = await fetch(`${base}/api/owner/studios/alpha/registry?year=2026`, { headers: auth(token) });
  const registryBook = XLSX.read(Buffer.from(await registry.arrayBuffer()));
  const registryRows = XLSX.utils.sheet_to_json(registryBook.Sheets[registryBook.SheetNames[0]], { defval: '' });
  const hodaya = registryRows.find((row) => row['שם'] === 'הודיה חקקאין');
  assert.equal(hodaya['מימשה זכאות'], 'לא');
  assert.equal(hodaya['ספטמבר 2026'], 'כן');
});

test('deleting sheet rows removes their arrivals and moves the rows below up', async () => {
  const token = await login('beta');
  const headers = { ...auth(token), 'Content-Type': 'application/json' };
  const add = async (day, row) => {
    const response = await fetch(`${base}/api/arrivals`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ date: `${day}/03/2027`, patient_name: `שורה ${row}`, sheet_row: row }),
    });
    assert.equal(response.status, 201);
  };
  await add('01', 0);
  await add('02', 1);
  await add('03', 3); // row 2 stays empty
  await add('04', 4);
  const deleted = await fetch(`${base}/api/arrivals/delete-rows`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ month: '2027-03', rows: [1, 2] }),
  });
  assert.deepEqual(await deleted.json(), { deleted: 1, rows: 2 });
  const state = await (await fetch(`${base}/api/state`, { headers: auth(token) })).json();
  const march = state.arrivals
    .filter((arrival) => arrival.date.startsWith('2027-03'))
    .map((arrival) => [arrival.sheet_row, arrival.patient_name])
    .sort((a, b) => a[0] - b[0]);
  assert.deepEqual(march, [[0, 'שורה 0'], [1, 'שורה 3'], [2, 'שורה 4']]);

  // Leave the studio's sheet empty for the tests that expect it.
  await fetch(`${base}/api/arrivals/delete-rows`, { method: 'POST', headers, body: JSON.stringify({ month: '2027-03', rows: [0, 1, 2] }) });
});

test('commitments imported into a studio sheet show on the board, and one admin sees both', async () => {
  const manager = await login('manager');
  const gamma = { ...auth(manager), 'X-Studio': 'gamma' };
  const csv = Buffer.from('שם,ת.ז,טלפון,מספר התחייבות,סוג התחייבות,התחייבות מחודש\nגלית גמא,301234567,050-1,B-9001,ילדים,12/2026\n', 'utf8');
  const form = new FormData();
  form.set('file', new File([csv], 'commitments.csv', { type: 'text/csv' }));
  const imported = await fetch(`${base}/api/commitments/import`, { method: 'POST', headers: gamma, body: form });
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).inserted, 1);

  // The manager opens the board without a second sign-in.
  const board = await (await fetch(`${base}/api/owner/studios/gamma?year=2026`, { headers: auth(manager) })).json();
  const december = board.groups.find((group) => group.month === '2026-12');
  const row = december.opened.find((item) => item.commitment_number === 'B-9001');
  assert.equal(row.patient_name, 'גלית גמא');
  assert.equal(row.phone, '050-1');
  assert.equal(row.type_label, '');
  const studios = await (await fetch(`${base}/api/owner/studios`, { headers: auth(manager) })).json();
  assert.ok(studios.find((studio) => studio.id === 'gamma').opened >= 1);

  // Deleting it from the sheet takes it off the board.
  const removed = await fetch(`${base}/api/commitments/B-9001`, { method: 'DELETE', headers: gamma });
  assert.equal(removed.status, 200);
  const after = await (await fetch(`${base}/api/owner/studios/gamma?year=2026`, { headers: auth(manager) })).json();
  assert.equal(after.groups.some((group) => group.opened.some((item) => item.commitment_number === 'B-9001')), false);

  // The owner's sign-in opens the studio sheets too.
  const owner = await login('owner');
  const state = await (await fetch(`${base}/api/state`, { headers: { ...auth(owner), 'X-Studio': 'gamma' } })).json();
  assert.equal(state.user.studio, 'gamma');
  assert.equal(state.studios.length, 3);
});

test('arrivals download is an excel workbook for one month or the whole file', async () => {
  const token = await login('alpha');
  const one = await fetch(`${base}/api/arrivals/export?month=2026-11`, { headers: auth(token) });
  assert.equal(one.status, 200);
  assert.match(one.headers.get('content-type'), /spreadsheet/);
  assert.match(one.headers.get('content-disposition'), /arrivals-2026-11\.xlsx/);
  const oneBook = XLSX.read(Buffer.from(await one.arrayBuffer()));
  assert.deepEqual(oneBook.SheetNames, ['נובמבר 2026']);
  assert.equal(oneBook.Workbook.Views[0].RTL, true);
  const november = oneBook.Sheets['נובמבר 2026'];
  assert.equal(november.A1.v, 'תאריך');
  assert.equal(november.G1.v, 'סטטוס');
  const rows = XLSX.utils.sheet_to_json(november, { defval: '' });
  const ronit = rows.find((row) => row['ת.ז'] === '012345678' && row['תאריך'] === '02/11/2026');
  assert.equal(ronit['שם'], 'רונית אברהם');
  assert.equal(ronit['סוג טיפול'], 'דיאטנית');
  assert.equal(ronit['מספר התחייבות'], 'C-1001');
  assert.equal(ronit['מספר הגעה'], '10');
  assert.equal(ronit['סטטוס'], '✔ הגעה אחרונה להתחייבות');
  const unknown = rows.find((row) => row['שם'] === 'ענת לא ברשימה');
  assert.equal(unknown['סטטוס'], '⚠ השם לא נמצא ברשימה');

  const all = await fetch(`${base}/api/arrivals/export`, { headers: auth(token) });
  assert.equal(all.status, 200);
  const allBook = XLSX.read(Buffer.from(await all.arrayBuffer()));
  assert.ok(allBook.SheetNames.includes('אוקטובר 2026'));
  assert.ok(allBook.SheetNames.includes('נובמבר 2026'));
  assert.ok(allBook.SheetNames.includes('דצמבר 2026'));
  assert.ok(allBook.SheetNames.length > 1);
  const october = XLSX.utils.sheet_to_json(allBook.Sheets['אוקטובר 2026'], { defval: '' });
  assert.equal(october[0]['שם'], 'יעל כהן');
  assert.equal(october[0]['תאריך'], '08/10/2026');

  const empty = await fetch(`${base}/api/arrivals/export?month=01/2026`, { headers: auth(token) });
  const emptyBook = XLSX.read(Buffer.from(await empty.arrayBuffer()));
  assert.deepEqual(emptyBook.SheetNames, ['ינואר 2026']);
  assert.equal(emptyBook.Sheets['ינואר 2026'].A1.v, 'תאריך');
  assert.equal(XLSX.utils.sheet_to_json(emptyBook.Sheets['ינואר 2026']).length, 0);

  const bad = await fetch(`${base}/api/arrivals/export?month=nope`, { headers: auth(token) });
  assert.equal(bad.status, 400);
});

test('each studio secretary sees only her own sheet, and the manager switches studios', async () => {
  const alpha = await login('alpha');
  const mix = await login('beta');
  await login('gamma');

  const mixState = await (await fetch(`${base}/api/state`, { headers: auth(mix) })).json();
  assert.equal(mixState.user.studio, 'beta');
  assert.deepEqual(mixState.studios.map((studio) => studio.id), ['beta']);
  assert.equal(mixState.patients.length, 0);
  assert.equal(mixState.arrivals.length, 0);

  const alphaState = await (await fetch(`${base}/api/state`, { headers: auth(alpha) })).json();
  const someArrival = alphaState.arrivals[0];
  const foreign = await fetch(`${base}/api/arrivals/${someArrival.id}`, { method: 'DELETE', headers: auth(mix) });
  assert.equal(foreign.status, 404);

  // A header cannot move a secretary to another studio.
  const spoofed = await (await fetch(`${base}/api/state`, { headers: auth(mix, { 'X-Studio': 'alpha' }) })).json();
  assert.equal(spoofed.arrivals.length, 0);

  const manager = await login('manager');
  const created = await fetch(`${base}/api/patients`, {
    method: 'POST',
    headers: auth(manager, { 'Content-Type': 'application/json', 'X-Studio': 'beta' }),
    body: JSON.stringify({ id_number: '012345678', name: 'רונית במיקס', phone: '' }),
  });
  assert.equal(created.status, 201);
  const managerState = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'beta' }) })).json();
  assert.equal(managerState.studios.length, 3);
  assert.deepEqual(managerState.patients.map((patient) => patient.name), ['רונית במיקס']);

  const after = await (await fetch(`${base}/api/state`, { headers: auth(alpha) })).json();
  assert.equal(after.patients.find((patient) => patient.id_number === '012345678').name, 'רונית אברהם');
});

test('a studio link opens that studio sheet, and a new link cuts off the old one', async () => {
  const manager = await login('manager');
  const listed = await (await fetch(`${base}/api/links`, { headers: auth(manager) })).json();
  assert.deepEqual(listed.links.map((link) => link.studio), ['alpha', 'beta', 'gamma']);
  const mix = listed.links.find((link) => link.studio === 'beta');
  assert.ok(mix.key.length >= 20);

  const secretary = await login('beta');
  const forbidden = await fetch(`${base}/api/links`, { headers: auth(secretary) });
  assert.equal(forbidden.status, 403);

  const openLink = (key) => fetch(`${base}/api/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  const opened = await openLink(mix.key);
  assert.equal(opened.status, 200);
  const { token, user } = await opened.json();
  assert.equal(user.studio, 'beta');
  assert.equal(user.role, 'secretary');
  const state = await (await fetch(`${base}/api/state`, { headers: auth(token, { 'X-Studio': 'alpha' }) })).json();
  assert.equal(state.user.studio, 'beta');
  assert.deepEqual(state.studios.map((studio) => studio.id), ['beta']);

  assert.equal((await openLink('not-a-real-key')).status, 404);
  assert.equal((await openLink('')).status, 404);

  const renewed = await (await fetch(`${base}/api/links/beta/renew`, { method: 'POST', headers: auth(manager) })).json();
  assert.notEqual(renewed.key, mix.key);
  assert.equal((await openLink(mix.key)).status, 404);
  assert.equal((await fetch(`${base}/api/state`, { headers: auth(token) })).status, 401);
  assert.equal((await openLink(renewed.key)).status, 200);
  const others = await (await fetch(`${base}/api/links`, { headers: auth(manager) })).json();
  assert.equal(others.links.find((link) => link.studio === 'alpha').key, listed.links.find((link) => link.studio === 'alpha').key);
});
test('the bot connector needs the manager-made key and edits through the sheet rules', async () => {
  const manager = await login('manager');
  const secretary = await login('alpha');
  assert.equal((await fetch(`${base}/api/bot-key`, { method: 'POST', headers: auth(secretary) })).status, 403);
  assert.deepEqual(await (await fetch(`${base}/api/bot-key`, { headers: auth(manager) })).json(), { active: false, created_at: null });

  let rpcId = 0;
  const mcp = (key, method, params = {}) => fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  assert.equal((await mcp('', 'tools/list')).status, 401);
  assert.equal((await mcp('sa_wrong', 'tools/list')).status, 401);

  const made = await (await fetch(`${base}/api/bot-key`, { method: 'POST', headers: auth(manager) })).json();
  assert.match(made.key, /^sa_/);
  assert.equal(made.active, true);
  const info = await (await fetch(`${base}/api/bot-key`, { headers: auth(manager) })).json();
  assert.equal(info.key, undefined);

  const init = await mcp(made.key, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  assert.equal(init.status, 200);
  const { instructions } = (await init.json()).result;
  assert.ok(instructions.includes('alpha'));
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  assert.ok(instructions.includes(`היום: ${today}`));

  const listed = await (await mcp(made.key, 'tools/list')).json();
  const names = listed.result.tools.map((item) => item.name);
  for (const name of ['find_patients', 'update_commitment', 'add_arrival', 'recent_changes']) assert.ok(names.includes(name), name);

  const call = async (name, args) => {
    const body = await (await mcp(made.key, 'tools/call', { name, arguments: args })).json();
    const { content, isError } = body.result;
    return isError ? { error: content[0].text } : JSON.parse(content[0].text);
  };

  const found = await call('find_patients', { studio: 'סטודיו אלפא', query: 'רונית' });
  assert.equal(found.total, 1);
  assert.ok(found.patients[0].commitments.some((item) => item.commitment_number === 'C-1002'));

  assert.deepEqual(await call('add_patient', { studio: 'beta', id_number: '111222333', name: 'בוטית בדיקה', phone: '050-0000000' }),
    { id_number: '111222333', name: 'בוטית בדיקה', phone: '050-0000000' });
  const added = await call('add_commitment', { studio: 'beta', commitment_number: 'B-1', patient_id: '111222333', type: 'דיאטנית', commitment_month: '11/2026' });
  assert.equal(added.valid_until, '2026-12');
  const changed = await call('update_commitment', { studio: 'beta', commitment_number: 'B-1', prior_arrivals: 9 });
  assert.equal(changed.type, 'dietitian');
  assert.equal(changed.prior_arrivals, 9);
  const arrival = await call('add_arrival', { studio: 'beta', date: '20/11/2026', patient_id: '111222333' });
  assert.equal(arrival.commitment_number, 'B-1');
  assert.equal(arrival.visit_number, 10);
  const moved = await call('update_arrival', { studio: 'beta', id: arrival.id, date: '21/11/2026' });
  assert.equal(moved.date, '2026-11-21');

  const bad = await call('update_commitment', { studio: 'beta', commitment_number: 'B-1', type: 'משהו' });
  assert.match(bad.error, /סוג ההתחייבות/);
  assert.match((await call('find_patients', { studio: 'nowhere', query: 'x' })).error, /אין סטודיו/);

  const changes = await call('recent_changes', { studio: 'beta', limit: 3 });
  assert.equal(changes[0].action, 'update_arrival');
  assert.equal(changes[0].actor, 'bot');
  assert.equal(changes[0].before.date, '2026-11-20');
  assert.equal(changes[2].action, 'update_commitment');
  assert.equal(changes[2].before.prior_arrivals, 0);

  // The web sheet sees the bot's changes, and the manager can read the log.
  const web = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'beta' }) })).json();
  assert.equal(web.commitments.find((item) => item.commitment_number === 'B-1').used, 10);
  const log = await (await fetch(`${base}/api/changes`, { headers: auth(manager, { 'X-Studio': 'beta' }) })).json();
  assert.equal(log[0].action, 'update_arrival');

  assert.deepEqual((await call('delete_arrival', { studio: 'beta', id: arrival.id })).deleted.id, arrival.id);

  const renewed = await (await fetch(`${base}/api/bot-key`, { method: 'POST', headers: auth(manager) })).json();
  assert.equal((await mcp(made.key, 'tools/list')).status, 401);
  assert.equal((await mcp(renewed.key, 'tools/list')).status, 200);
  const secret = (key) => fetch(`${base}/mcp/${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal((await secret(renewed.key)).status, 200);
  assert.equal((await secret(made.key)).status, 401);
  assert.equal((await secret('sa_wrong')).status, 401);
  await fetch(`${base}/api/bot-key`, { method: 'DELETE', headers: auth(manager) });
  assert.equal((await secret(renewed.key)).status, 401);
  assert.equal((await mcp(renewed.key, 'tools/list')).status, 401);
});
test('the one-time Google Sheets move previews, then replaces the arrivals in the file\'s dates', async () => {
  const manager = await login('manager');
  const post = (body) => fetch(`${base}/api/arrivals`, {
    method: 'POST',
    headers: auth(manager, { 'X-Studio': 'gamma', 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  assert.equal((await post({ date: '05/11/2026', patient_name: 'הוקלדה באתר' })).status, 201);
  assert.equal((await post({ date: '20/11/2026', patient_name: 'אחרי הקובץ' })).status, 201);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['תאריך הגעה', 'שם', 'ת.ז', 'מספר התחייבות'],
    ['02/11/2026', 'גוגלית ראשונה', '700000001', 'G-1'],
    ['11/09/2026', 'גוגלית ראשונה', '700000001', 'G-1'],
    ['16/11/2026', 'גוגלית ראשונה', '700000001', 'G-1'],
    ['16/11/2026', 'גוגלית ראשונה', '700000001', 'G-1'],
    ['10/11/2026', 'לא ידועה', '', ''],
    ['31/02/2026', 'גוגלית שנייה', '700000002', ''],
  ]), 'חודש 11');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['שם', 'ת.ז', 'טלפון', 'מספר התחייבות', 'תקפה מחודש', 'תקפה עד חודש', 'הגעות קודמות'],
    ['גוגלית ראשונה', '700000001', '050-1', 'G-1', 'אוקטובר', 'נובמבר', '4'],
  ]), 'התחייבויות');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['שם', 'ת.ז', 'טלפון'],
    ['גוגלית שנייה', '700000002', '050-2'],
  ]), 'מאגר');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const send = async (apply) => {
    const body = new FormData();
    body.append('file', new Blob([buffer]), 'old.xlsx');
    if (apply) body.append('apply', '1');
    const response = await fetch(`${base}/api/import/google-sheet`, { method: 'POST', headers: auth(manager, { 'X-Studio': 'gamma' }), body });
    assert.equal(response.status, 200);
    return response.json();
  };

  const preview = await send(false);
  assert.equal(preview.applied, false);
  assert.equal(preview.arrivals.new, 4);
  assert.deepEqual(preview.arrivals.new_by_month, { '2026-11': 4 });
  assert.equal(preview.arrivals.from, '2026-11-02');
  assert.equal(preview.arrivals.to, '2026-11-16');
  assert.equal(preview.arrivals.replaced, 1);
  assert.equal(preview.arrivals.kept_outside, 1);
  assert.equal(preview.arrivals.twice_same_day, 1);
  assert.equal(preview.problems.swapped_date.count, 1);
  assert.equal(preview.problems.no_id.count, 1);
  assert.equal(preview.problems.bad_date.count, 1);
  assert.equal(preview.commitments.new, 1);
  assert.equal(preview.patients.new, 2);
  let state = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'gamma' }) })).json();
  assert.equal(state.arrivals.length, 2);

  const applied = await send(true);
  assert.equal(applied.applied, true);
  state = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'gamma' }) })).json();
  const commitment = state.commitments.find((item) => item.commitment_number === 'G-1');
  assert.equal(commitment.commitment_month, '2026-10');
  assert.equal(commitment.used, 8);
  const ordered = [...state.arrivals].sort((a, b) => a.sheet_row - b.sheet_row);
  assert.deepEqual(ordered.map((item) => [item.date, item.name, item.visit_number]), [
    ['2026-11-02', 'גוגלית ראשונה', 5],
    ['2026-11-09', 'גוגלית ראשונה', 6],
    ['2026-11-16', 'גוגלית ראשונה', 7],
    ['2026-11-16', 'גוגלית ראשונה', 8],
    ['2026-11-20', 'אחרי הקובץ', null],
  ]);

  const again = await send(true);
  assert.equal(again.arrivals.replaced, 4);
  state = await (await fetch(`${base}/api/state`, { headers: auth(manager, { 'X-Studio': 'gamma' }) })).json();
  assert.equal(state.arrivals.length, 5);
  const log = await (await fetch(`${base}/api/changes`, { headers: auth(manager, { 'X-Studio': 'gamma' }) })).json();
  assert.equal(log[0].action, 'import_google_sheet');
  assert.equal(log[0].after.arrival_ids.length, 4);
  assert.equal(log[0].before.arrivals.length, 4);
});
});

// Runs outside the suite above: it starts its own demo database in a child process.
// Runs the child processes without blocking: a blocked event loop lets the test server's idle
// keep-alive connections time out under the next test's first request ("fetch failed" in CI).
test('the demo keeps its bot key from STUDIO_DEMO_BOT_KEY when its database starts over', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-demo-'));
  const dbUrl = new URL('./db.js', import.meta.url).href;
  const check = `const { checkBotKey } = await import(${JSON.stringify(dbUrl)});
    console.log(checkBotKey('sa_demo_fixed'), checkBotKey('sa_other'));`;
  try {
    for (let start = 0; start < 2; start += 1) {
      fs.rmSync(path.join(dir, 'demo.db'), { force: true });
      const { stdout: out } = await promisify(execFile)(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', check], {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          STUDIO_SEED: 'demo',
          STUDIO_DB: path.join(dir, 'demo.db'),
          STUDIO_DEMO_BOT_KEY: 'sa_demo_fixed',
        },
        encoding: 'utf8',
      });
      assert.equal(out.trim(), 'true false');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("The health fund's site export sets each commitment's prior arrivals and type", async () => {
  const { run, get } = await import('./db.js');
  run(
    "INSERT INTO commitments (studio_id, commitment_number, patient_id, type, commitment_month, valid_from, valid_until, prior_arrivals) VALUES ('alpha', '1388819573', '211744578', 'dietitian', '2026-09', '2026-09', '2026-11', 0)",
  );
  run(
    "INSERT INTO arrivals (studio_id, date, patient_id, patient_name, created_at) VALUES ('alpha', '2026-10-06', '211744578', 'הודיה חקקאין', '2026-10-06')",
  );
  const cells = (row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
  const html = `\ufeff<table>${[
    ['מס"ד', 'תאריך הטיפול', 'שם מלא', 'מספר זהות', 'התחייבות', 'קוד טיפול', 'טיפול', 'כמות', 'מספר סדנא'],
    ['1', '15/09/2026', 'הודיה    חקקאין', '21174457', '1388819573', '80060', 'פעילות גופנית לגיל השלישי', '1', '19696'],
    ['2', '22/09/2026', 'הודיה    חקקאין', '21174457', '1388819573', '80060', 'פעילות גופנית לגיל השלישי', '1', '19696'],
    ['3', '22/09/2026', 'הודיה    חקקאין', '21174457', '1388819573', '80060', 'פעילות גופנית לגיל השלישי', '1', '19696'],
    ['4', '06/10/2026', 'הודיה    חקקאין', '21174457', '1388819573', '80060', 'פעילות גופנית לגיל השלישי', '1', '19696'],
    ['5', '01/10/2026', 'לא במערכת', '1234567', '555000111', '80046', "סדנא לירידת משקל-דיאטנית 10 מ'", '1', '20843'],
  ].map(cells).join('')}</table>`;

  const report = readHmoReport(Buffer.from(html, 'utf8'), 'הגעות.xls');
  const hodaya = report.find((row) => row.commitment_number === '1388819573');
  assert.equal(hodaya.person_name, 'הודיה חקקאין');
  // The same date twice is a double report, and the health fund counts both.
  assert.deepEqual(hodaya.dates, ['2026-09-15', '2026-09-22', '2026-09-22', '2026-10-06']);

  const token = await login('owner');
  const form = new FormData();
  form.set('file', new File([html], 'הגעות.xls'));
  const uploaded = await fetch(`${base}/api/owner/studios/alpha/report`, { method: 'POST', headers: auth(token), body: form });
  const body = await uploaded.json();
  assert.equal(uploaded.status, 200);
  assert.equal(body.matched, 1);
  assert.equal(body.notInApp, 1);

  const commitment = get("SELECT type, prior_arrivals FROM commitments WHERE studio_id = 'alpha' AND commitment_number = '1388819573'");
  // 4 reported dates, less 06/10 (an arrival in the app).
  assert.equal(commitment.prior_arrivals, 3);
  assert.equal(commitment.type, 'senior');
  // A commitment that is not in the app is not added anywhere.
  assert.equal(get("SELECT COUNT(*) AS n FROM commitments WHERE commitment_number = '555000111'").n, 0);
  assert.equal(get("SELECT COUNT(*) AS n FROM hmo_lines WHERE commitment_number = '555000111'").n, 0);
});

describe('monthly the health fund report, one workshop at a time', { concurrency: false }, () => {
  // Last month is the report month, reported on its last day, so the test never needs a future date.
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const pad = (n) => String(n).padStart(2, '0');
  const M = `${monthStart.getFullYear()}-${pad(monthStart.getMonth() + 1)}`;
  const lastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const reportDate = `${M}-${pad(lastDay)}`;
  const twoAgo = (() => {
    const date = new Date(monthStart.getFullYear(), monthStart.getMonth() - 2, 1);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  })();
  let headers;
  let batchId;

  async function call(method, url, body) {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.arrayBuffer();
    return { status: response.status, data };
  }

  test('the proposal selects real arrivals and approval marks them reported', async () => {
    headers = { ...auth(await login('manager')), 'X-Studio': 'beta' };
    for (const [id, name] of [['311111111', 'אסנת אור'], ['322222222', 'בלהה בר'], ['333333333', 'גילה גל']]) {
      assert.equal((await call('POST', '/api/patients', { id_number: id, name })).status, 201);
    }
    const commitments = [
      ['W-OLD', '311111111', twoAgo, 6],
      ['W-NEW', '322222222', M, 0],
      ['W-NEW2', '333333333', M, 0],
    ];
    for (const [number, patient, opened, prior] of commitments) {
      const added = await call('POST', '/api/commitments', { commitment_number: number, patient_id: patient, type: 'dietitian', commitment_month: opened, prior_arrivals: prior });
      assert.equal(added.status, 201, JSON.stringify(added.data));
    }
    for (let day = 2; day <= 7; day += 1) await call('POST', '/api/arrivals', { patient_id: '322222222', date: `${M}-${pad(day)}` });
    for (const day of [3, 4]) await call('POST', '/api/arrivals', { patient_id: '333333333', date: `${M}-${pad(day)}` });

    const snap = await call('GET', `/api/report/snapshot?report_date=${reportDate}`);
    assert.equal(snap.status, 200, JSON.stringify(snap.data));
    const dietitian = snap.data.types.find((item) => item.type === 'dietitian');
    assert.equal(dietitian.unreported, 8);

    const proposal = await call('POST', '/api/report/proposal', { number: '20901', type: 'dietitian', target: 5, report_date: reportDate });
    assert.equal(proposal.status, 200, JSON.stringify(proposal.data));
    assert.equal(proposal.data.counts.real, 5);

    const approved = await call('POST', '/api/report/approve', {
      number: '20901', type: 'dietitian', target: 5, report_date: reportDate,
      real: proposal.data.real,
    });
    assert.equal(approved.status, 201, JSON.stringify(approved.data));
    batchId = approved.data.batch_id;
    assert.equal(approved.data.workshop.total, 5);

    const state = (await call('GET', '/api/state')).data;
    assert.equal(state.arrivals.filter((item) => item.reported).length, 5);

    const again = await call('POST', '/api/report/proposal', { number: '20902', type: 'dietitian', target: 10, report_date: reportDate });
    assert.equal(again.data.counts.real, 3, 'reported arrivals are not offered again');
  });

  test('the bot file has ID, Commitment, Workshop, Date1–Date10 and ClientName', async () => {
    const file = await call('GET', `/api/report/batches/${batchId}/export`);
    assert.equal(file.status, 200);
    const sheet = XLSX.read(Buffer.from(file.data), { type: 'buffer' }).Sheets['בוט'];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
    assert.deepEqual(rows[0].slice(0, 3), ['ID', 'Commitment', 'Workshop']);
    assert.equal(rows[0][3], 'Date1');
    assert.equal(rows[0].at(-1), 'ClientName');
    assert.equal(rows.length - 1, 2);
  });

  test('the bot result: a failed real arrival is unreported again, failures are grouped', async () => {
    const file = await call('GET', `/api/report/batches/${batchId}/export`);
    const workbook = XLSX.read(Buffer.from(file.data), { type: 'buffer' });
    const sheet = workbook.Sheets['בוט'];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
    rows.slice(1).forEach((row, index) => {
      const dates = row.slice(3, 13).filter((cell) => cell !== undefined && cell !== null && cell !== '').length;
      let status = `בוצע בהצלחה (הוזנו ${dates} מתוך ${dates} טיפולים מהאקסל)`;
      if (row[1] === 'W-NEW') status = 'נכשל - מטופל לא זכאי לטיפול';
      sheet[XLSX.utils.encode_cell({ r: index + 1, c: 13 })] = { t: 's', v: status };
    });
    const form = new FormData();
    form.append('file', new Blob([XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })]), 'דיווח_עם_סטטוס.xlsx');
    const response = await fetch(`${base}/api/report/bot-result`, { method: 'POST', headers, body: form });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.failed_real, 3);
    assert.equal(result.confirmed, 2);
    assert.deepEqual(result.failures.map((group) => group.group), ['not_eligible']);

    const state = (await call('GET', '/api/state')).data;
    assert.equal(state.arrivals.filter((item) => item.reported).length, 2);
    const workshop = (await call('GET', '/api/report/workshops/20901')).data.workshop;
    assert.equal(workshop.real, 2);
  });

  test('the bot pulls an approved workshop with its key and sends each row back, no files', async () => {
    const created = await call('POST', '/api/bot-key');
    const bot = { Authorization: `Bearer ${created.data.key}`, 'Content-Type': 'application/json' };
    const botCall = async (method, url, body) => {
      const response = await fetch(`${base}${url}`, { method, headers: bot, body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json() };
    };
    assert.equal((await fetch(`${base}/api/bot/report/batches`)).status, 401);

    const proposal = await call('POST', '/api/report/proposal', { number: '20903', type: 'dietitian', target: 4, report_date: reportDate });
    const approved = await call('POST', '/api/report/approve', {
      number: '20903', type: 'dietitian', target: 4, report_date: reportDate,
      real: proposal.data.real,
    });
    assert.equal(approved.status, 201, JSON.stringify(approved.data));
    const id = approved.data.batch_id;

    const pending = await botCall('GET', '/api/bot/report/batches');
    const batch = pending.data.batches.find((item) => item.id === id);
    assert.ok(batch, 'the approved workshop waits for the bot');
    assert.equal(batch.workshop, '20903');
    assert.equal(batch.mode, 'daily');
    assert.equal(batch.rows.reduce((sum, row) => sum + row.dates.length, 0), 4);
    assert.ok(batch.rows.every((row) => row.Workshop === '20903' && row.ID && row.Commitment));

    assert.equal((await botCall('POST', `/api/bot/report/batches/${id}/start`)).status, 200);
    const cancel = await call('DELETE', `/api/report/batches/${id}`);
    assert.equal(cancel.status, 400, 'a workshop the bot started cannot be cancelled');

    const [first, ...rest] = batch.rows;
    const failed = await botCall('POST', `/api/bot/report/batches/${id}/rows`, {
      ID: first.ID, Commitment: first.Commitment, dates: first.dates, AutomationStatus: 'נכשל - התחייבות מנוצלת',
    });
    assert.equal(failed.data.failures[0].group, 'used');
    for (const row of rest) {
      const done = await botCall('POST', `/api/bot/report/batches/${id}/rows`, {
        ID: row.ID, Commitment: row.Commitment, dates: row.dates,
        AutomationStatus: `בוצע בהצלחה (הוזנו ${row.dates.length} מתוך ${row.dates.length} טיפולים)`,
      });
      assert.equal(done.status, 200);
    }
    assert.equal((await botCall('POST', `/api/bot/report/batches/${id}/finish`)).status, 200);
    const after = await botCall('GET', '/api/bot/report/batches');
    assert.ok(!after.data.batches.some((item) => item.id === id), 'finished batch leaves the queue');
  });

  test('the manager history lists reported arrivals and supports date updates', async () => {
    const history = await call('GET', '/api/history');
    assert.equal(history.status, 200);
    const reported = history.data.rows.find((row) => row.workshop_number === '20901');
    assert.ok(reported);
    assert.equal(reported.kind, 'real');
    assert.equal(reported.report_status, 'confirmed');
  });

  test('commitment import can preview suspicious rows, save without a type, and take the type from the bot', async () => {
    const manager = await login('manager');
    const mix = { ...auth(manager), 'X-Studio': 'beta' };
    const csv = Buffer.from(
      [
        'שם,ת"ז,טלפון,מספר התחייבות,סוג התחייבות,חודש פתיחה',
        'בדיקת ייבוא,1228819573,050-1,211744578,,12/2026',
        'בדיקת ייבוא,000000018,050-1,211744578,,12/2026',
      ].join('\n'),
      'utf8',
    );
    const previewForm = new FormData();
    previewForm.set('file', new File([csv], 'commitments.csv', { type: 'text/csv' }));
    previewForm.set('apply', '0');
    const preview = await (await fetch(`${base}/api/commitments/import`, { method: 'POST', headers: mix, body: previewForm })).json();
    assert.ok(preview.warnings.some((item) => /הוחלפו/.test(item.message)));
    assert.equal(preview.missing_type, 1);

    const saveForm = new FormData();
    saveForm.set('file', new File([csv], 'commitments.csv', { type: 'text/csv' }));
    const saved = await fetch(`${base}/api/commitments/import`, { method: 'POST', headers: mix, body: saveForm });
    assert.equal(saved.status, 200);
    let state = await (await fetch(`${base}/api/state`, { headers: mix })).json();
    const opened = state.commitments.find((row) => row.commitment_number === '211744578');
    assert.equal(opened?.type, '');
    assert.ok(state.review.some((row) => row.commitment_number === '211744578'));
    const createdKey = await call('POST', '/api/bot-key');
    const bot = { Authorization: `Bearer ${createdKey.data.key}`, 'Content-Type': 'application/json' };
    const pendingTypes = await (await fetch(`${base}/api/bot/types/pending`, { headers: bot })).json();
    assert.ok(pendingTypes.rows.some((row) => row.Commitment === '211744578' && row.studio === 'beta' && row.commitment_month === '2026-12'));
    const typedByBot = await fetch(`${base}/api/bot/types/rows`, {
      method: 'POST',
      headers: bot,
      body: JSON.stringify({ studio: 'beta', ID: '000000018', Commitment: '211744578', 'סוג התחייבות': 'ילדים' }),
    });
    assert.equal(typedByBot.status, 200);
    state = await (await fetch(`${base}/api/state`, { headers: mix })).json();
    assert.equal(state.commitments.find((row) => row.commitment_number === '211744578')?.type, 'children');

    const failedByBot = await fetch(`${base}/api/bot/types/rows`, {
      method: 'POST',
      headers: bot,
      body: JSON.stringify({
        studio: 'beta',
        ID: '000000018',
        Commitment: '211744578',
        'סוג התחייבות': 'DVL0012-מבוטח לא זכאי לטיפול',
      }),
    });
    assert.equal(failedByBot.status, 200);
    const failedBody = await failedByBot.json();
    assert.equal(failedBody.type, 'DVL0012-מבוטח לא זכאי לטיפול');
    assert.equal(failedBody.classified, false);
    state = await (await fetch(`${base}/api/state`, { headers: mix })).json();
    const failedRow = state.commitments.find((row) => row.commitment_number === '211744578');
    assert.equal(failedRow?.type, 'DVL0012-מבוטח לא זכאי לטיפול');
    assert.equal(failedRow?.type_label, 'DVL0012-מבוטח לא זכאי לטיפול');
    const pendingAfterError = await (await fetch(`${base}/api/bot/types/pending`, { headers: bot })).json();
    assert.equal(pendingAfterError.rows.some((row) => row.Commitment === '211744578'), false);

    const types = Buffer.from('ת.ז,מספר התחייבות,סוג התחייבות\n000000018,211744578,ילדים\n', 'utf8');
    const typeForm = new FormData();
    typeForm.set('file', new File([types], 'types.csv', { type: 'text/csv' }));
    const typed = await fetch(`${base}/api/commitments/types`, { method: 'POST', headers: mix, body: typeForm });
    assert.equal(typed.status, 200);
    state = await (await fetch(`${base}/api/state`, { headers: mix })).json();
    assert.equal(state.commitments.find((row) => row.commitment_number === '211744578')?.type, 'children');

    await fetch(`${base}/api/commitments/211744578`, { method: 'DELETE', headers: mix });
    await fetch(`${base}/api/patients/000000018`, { method: 'DELETE', headers: mix });
  });

  test('Studio Gamma monthly report splits by account and drops leading zeros from the id', async () => {
    const manager = await login('manager');
    const gamma = { ...auth(manager), 'X-Studio': 'gamma', 'Content-Type': 'application/json' };
    await fetch(`${base}/api/patients`, {
      method: 'POST',
      headers: gamma,
      body: JSON.stringify({ id_number: '000000018', name: 'דנה בדיקה', phone: '' }),
    });
    await fetch(`${base}/api/commitments`, {
      method: 'POST',
      headers: gamma,
      body: JSON.stringify({ commitment_number: 'OLD-1', patient_id: '000000018', type: 'dietitian', commitment_month: '2026-09' }),
    });
    await fetch(`${base}/api/arrivals`, {
      method: 'POST',
      headers: gamma,
      body: JSON.stringify({ date: '2026-09-08', patient_id: '000000018' }),
    });
    const oldFile = await fetch(`${base}/api/export?month=2026-09&account=old`, { headers: gamma });
    const newFile = await fetch(`${base}/api/export?month=2026-09&account=new`, { headers: gamma });
    assert.equal(oldFile.status, 200);
    const oldBytes = Buffer.from(await oldFile.arrayBuffer());
    const newBytes = Buffer.from(await newFile.arrayBuffer());
    const oldSheet = XLSX.read(oldBytes).Sheets['בוט'];
    const oldReport = readHmoReport(oldBytes, 'old.xlsx');
    const newReport = readHmoReport(newBytes, 'new.xlsx');
    assert.equal(oldReport.some((row) => row.commitment_number === 'OLD-1'), true);
    assert.equal(String(oldSheet.A2.v), '18');
    assert.equal(newReport.some((row) => row.commitment_number === 'OLD-1'), false);

    const state = await (await fetch(`${base}/api/state`, { headers: gamma })).json();
    const arrival = state.arrivals.find((row) => row.patient_id === '000000018');
    if (arrival) await fetch(`${base}/api/arrivals/${arrival.id}`, { method: 'DELETE', headers: gamma });
    await fetch(`${base}/api/commitments/OLD-1`, { method: 'DELETE', headers: gamma });
    await fetch(`${base}/api/patients/000000018`, { method: 'DELETE', headers: gamma });
  });

  test('Studio Alpha is out of the workshop report, and the holiday list can be reviewed', async () => {
    const alpha = await fetch(`${base}/api/report/snapshot`, { headers: { ...headers, 'X-Studio': 'alpha' } });
    assert.equal(alpha.status, 400);
    const list = (await call('GET', '/api/report/holidays?year=2026')).data;
    const kippur = list.days.find((day) => day.date === '2026-09-21');
    assert.equal(kippur.blocked, true);
    assert.match(kippur.name, /כפור/);
    const freed = (await call('PUT', '/api/report/holidays/2026-09-21', { blocked: false })).data;
    assert.equal(freed.days.find((day) => day.date === '2026-09-21').blocked, false);
    const approved = (await call('POST', '/api/report/holidays/2026/approve')).data;
    assert.ok(approved.approved_at);
  });
});
