import express from 'express';
import { idForBot } from '../checks.js';
import { readBotResult, reportBuffer } from '../excel.js';
import { approveHolidays, holidayList, setHolidayChoice } from '../holidays.js';
import { parseDateInput } from '../logic.js';
import {
  approve,
  batchBotRows,
  blockedCommitments,
  cancelBatch,
  importBotResult,
  listWorkshops,
  propose,
  reportedRows,
  snapshot,
  unblockCommitment,
  workshopInfo,
} from '../report.js';
import { httpError } from '../sheet.js';
import { actor, asyncRoute, requireManager, requireSheet, requireUser, upload } from '../http/middleware.js';

// The monthly health-fund report, one workshop at a time: the snapshot, the proposal, the approval,
// the bot's file, the bot's result, and the holiday list. For the manager only.
export function reportRoutes() {
  const router = express.Router();
  const guard = [requireUser, requireSheet, requireManager];

  router.get('/api/report/snapshot', ...guard, asyncRoute((req, res) => {
    res.json(snapshot(req.studio, req.query));
  }));

  router.get('/api/report/workshops', ...guard, asyncRoute((req, res) => {
    res.json({ workshops: listWorkshops(req.studio) });
  }));

  router.get('/api/report/workshops/:number', ...guard, asyncRoute((req, res) => {
    res.json({ workshop: workshopInfo(req.studio, req.params.number) });
  }));

  router.post('/api/report/proposal', ...guard, asyncRoute((req, res) => {
    res.json(propose(req.studio, req.body));
  }));

  router.post('/api/report/approve', ...guard, asyncRoute((req, res) => {
    res.status(201).json(approve(req.studio, req.body, actor(req)));
  }));

  router.get('/api/report/rows', ...guard, asyncRoute((req, res) => {
    res.json({ rows: reportedRows(req.studio) });
  }));

  router.post('/api/report/additions/remove', ...guard, asyncRoute((req, res) => {
    res.json(removeAdditions(req.studio, req.body.ids, actor(req)));
  }));

  router.put('/api/report/additions/:id/correction', ...guard, asyncRoute((req, res) => {
    setCorrection(req.studio, req.params.id, String(req.body.correction ?? ''), actor(req));
    res.json({ ok: true });
  }));

  router.put('/api/report/additions/:id', ...guard, asyncRoute((req, res) => {
    res.json(updateAddition(req.studio, req.params.id, req.body, actor(req)));
  }));

  router.delete('/api/report/batches/:id', ...guard, asyncRoute((req, res) => {
    res.json(cancelBatch(req.studio, req.params.id, actor(req)));
  }));

  router.get('/api/report/batches/:id/export', ...guard, asyncRoute((req, res) => {
    const { batch, rows } = batchBotRows(req.studio, req.params.id);
    const buffer = reportBuffer(rows.map((row) => ({ ...row, id_number: idForBot(req.studio, row.id_number) })), batch.workshop_number);
    const name = `סדנה-${batch.workshop_number}-${batch.month}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="workshop-${batch.workshop_number}-${batch.month}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
    res.send(Buffer.from(buffer));
  }));

  router.post('/api/report/bot-result', ...guard, upload.single('file'), asyncRoute((req, res) => {
    if (!req.file) throw httpError('לא נבחר קובץ');
    res.json(importBotResult(req.studio, readBotResult(req.file.buffer, req.file.originalname), actor(req)));
  }));

  router.get('/api/report/blocked', ...guard, asyncRoute((req, res) => {
    res.json({ commitments: blockedCommitments(req.studio) });
  }));

  router.delete('/api/report/blocked/:number', ...guard, asyncRoute((req, res) => {
    unblockCommitment(req.studio, decodeURIComponent(req.params.number));
    res.json({ ok: true });
  }));

  router.get('/api/report/holidays', ...guard, asyncRoute((req, res) => {
    const year = String(req.query.year || new Date().getFullYear());
    if (!/^\d{4}$/.test(year)) throw httpError('שנה לא תקינה');
    res.json(holidayList(year));
  }));

  router.put('/api/report/holidays/:date', ...guard, asyncRoute((req, res) => {
    const date = parseDateInput(req.params.date);
    if (!date) throw httpError('תאריך לא תקין');
    setHolidayChoice(date, Boolean(req.body.blocked), String(req.body.name || '').trim());
    res.json(holidayList(date.slice(0, 4)));
  }));

  router.post('/api/report/holidays/:year/approve', ...guard, asyncRoute((req, res) => {
    const year = String(req.params.year);
    if (!/^\d{4}$/.test(year)) throw httpError('שנה לא תקינה');
    approveHolidays(year);
    res.json(holidayList(year));
  }));

  return router;
}
