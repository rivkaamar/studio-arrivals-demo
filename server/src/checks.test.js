import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commitmentAccount,
  flagSheet,
  idForBot,
  israeliIdChecksum,
  looksLikeSwappedCommitment,
} from './checks.js';
import { findAttendees, findArrivedWithoutMonthCommitment } from './logic.js';

test('Israeli check digit accepts a real-looking id and rejects a made-up sample', () => {
  assert.equal(israeliIdChecksum('000000018'), true);
  assert.equal(israeliIdChecksum('012345678'), false);
});

test('a 9-digit commitment with a longer id looks swapped', () => {
  assert.equal(looksLikeSwappedCommitment('211744578', '1228819573'), true);
  assert.equal(looksLikeSwappedCommitment('000000018', '000000018'), true);
  assert.equal(looksLikeSwappedCommitment('128388138', '058632092'), false);
  assert.equal(looksLikeSwappedCommitment('C-1001', '012345678'), false);
});

test('Studio Gamma sends ids without the leading zeros the site stored', () => {
  assert.equal(idForBot('gamma', '059785474'), '59785474');
  assert.equal(idForBot('beta', '059785474'), '059785474');
});

test('Studio Gamma accounts follow the opening month, not the visit date', () => {
  assert.equal(commitmentAccount('gamma', '2026-09').name, 'חשבון ראשי (ישן)');
  assert.equal(commitmentAccount('gamma', '2026-10').name, 'חשבון ראשי');
  assert.equal(commitmentAccount('beta', '2026-10'), null);
});

test('review flags a future date, a same-day duplicate, and a missing type', () => {
  const flagged = flagSheet({
    studio: 'beta',
    today: '2026-11-20',
    patients: [{ id_number: '000000018', name: 'נועה לוי', phone: '' }],
    commitments: [{
      commitment_number: 'M-1',
      patient_id: '000000018',
      patient_name: 'נועה לוי',
      type: '',
      commitment_month: '2026-11',
      status_label: 'פעילה',
    }],
    arrivals: [
      {
        id: 1,
        date: '2026-11-21',
        patient_id: '000000018',
        patient_name: 'נועה לוי',
        name: 'נועה לוי',
        id_number: '000000018',
        commitment_number: 'M-1',
        status: 'ok',
        status_label: '✔ תקין',
        created_at: '2026-11-21T10:00:00.000Z',
      },
      {
        id: 2,
        date: '2026-11-21',
        patient_id: '000000018',
        patient_name: 'נועה לוי',
        name: 'נועה לוי',
        id_number: '000000018',
        commitment_number: 'M-1',
        status: 'ok',
        status_label: '✔ תקין',
        created_at: '2026-11-21T11:00:00.000Z',
      },
    ],
  });
  assert.ok(flagged.arrivals[0].flags.includes('תאריך עתידי'));
  assert.ok(flagged.arrivals[0].flags.includes('אותה מטופלת פעמיים באותו יום'));
  assert.ok(flagged.commitments[0].flags.includes('חסר סוג התחייבות'));
  assert.ok(flagged.review.some((row) => row.kind === 'arrival'));
});

test('review flags a classification error stored as the commitment type', () => {
  const flagged = flagSheet({
    studio: 'beta',
    today: '2026-11-20',
    patients: [{ id_number: '000000018', name: 'נועה לוי', phone: '' }],
    commitments: [{
      commitment_number: 'M-1',
      patient_id: '000000018',
      patient_name: 'נועה לוי',
      type: 'DVL0003-מספר התחייבות שגוי',
      commitment_month: '2026-11',
      status_label: 'פעילה',
    }],
    arrivals: [],
  });
  assert.ok(flagged.commitments[0].flags.includes('DVL0003-מספר התחייבות שגוי'));
});

test('late recording is flagged in the next month, not after an old sheet is imported', () => {
  const patient = { id_number: '000000018', name: 'נועה לוי', phone: '' };
  const commitment = {
    commitment_number: 'M-1',
    patient_id: '000000018',
    patient_name: 'נועה לוי',
    type: 'dietitian',
    commitment_month: '2026-11',
    status_label: 'פעילה',
  };
  const late = flagSheet({
    studio: 'beta',
    today: '2026-12-24',
    patients: [patient],
    commitments: [commitment],
    arrivals: [{
      id: 1,
      date: '2026-11-04',
      patient_id: '000000018',
      patient_name: 'נועה לוי',
      name: 'נועה לוי',
      id_number: '000000018',
      commitment_number: 'M-1',
      status: 'ok',
      status_label: '✔ תקין',
      created_at: '2026-12-23T22:22:38.878Z',
    }],
  });
  const imported = flagSheet({
    studio: 'gamma',
    today: '2026-12-24',
    patients: [patient],
    commitments: [{ ...commitment, commitment_month: '2026-08' }],
    arrivals: [{
      id: 2,
      date: '2026-08-09',
      patient_id: '000000018',
      patient_name: 'נועה לוי',
      name: 'נועה לוי',
      id_number: '000000018',
      commitment_number: 'M-1',
      status: 'ok',
      status_label: '✔ תקין',
      created_at: '2026-12-02T15:29:05.013Z',
    }],
  });
  assert.ok(late.arrivals[0].flags.includes('נרשמה אחרי סוף החודש'));
  assert.equal(imported.arrivals[0].flags.includes('נרשמה אחרי סוף החודש'), false);
});

test('arrived without a commitment opened that month includes a woman with no commitment at all', () => {
  const patients = [
    { id_number: '000000018', name: 'נועה לוי', phone: '050' },
    { id_number: '000000026', name: 'רחל כהן', phone: '' },
  ];
  const commitments = [{
    commitment_number: 'M-1',
    patient_id: '000000018',
    type: 'dietitian',
    commitment_month: '2026-11',
    valid_from: '2026-11',
    valid_until: '2026-12',
    prior_arrivals: 0,
    studio_id: 'beta',
  }];
  const arrivals = [
    { id: 1, date: '2026-11-04', patient_id: '000000018', patient_name: 'נועה לוי' },
    { id: 2, date: '2026-11-05', patient_id: '000000026', patient_name: 'רחל כהן' },
  ];
  const opened = findAttendees(patients, commitments, arrivals, '2026-11', '2026-11-01', '2026-11-30');
  const extra = findArrivedWithoutMonthCommitment(patients, commitments, arrivals, '2026-11', '2026-11-01', '2026-11-30');
  assert.deepEqual(opened.map((row) => row.id_number), ['000000018']);
  assert.deepEqual(extra.map((row) => row.id_number), ['000000026']);
  assert.equal(extra[0].commitment_number, '');
});
