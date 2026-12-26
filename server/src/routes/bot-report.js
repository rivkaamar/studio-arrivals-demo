import express from 'express';
import { checkBotKey } from '../db.js';
import { asyncRoute } from '../http/middleware.js';
import { botRowResult, finishBotBatch, pendingBotBatches, startBotBatch } from '../report.js';
import { applyBotType, pendingBotTypes } from '../type-queue.js';

// The health-fund bot pulls approved workshops from here and sends back each row's result,
// so no file goes back and forth. It signs in with the bot key (Authorization: Bearer <key>).
function requireBotKey(req, res, next) {
  const header = String(req.headers.authorization || '');
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : String(req.headers['x-api-key'] || '').trim();
  if (!checkBotKey(key)) {
    res.status(401).json({ error: 'מפתח הבוט חסר או לא בתוקף' });
    return;
  }
  next();
}

export function botReportRoutes() {
  const router = express.Router();

  router.get('/api/bot/report/batches', requireBotKey, asyncRoute((req, res) => {
    res.json({ batches: pendingBotBatches() });
  }));

  router.post('/api/bot/report/batches/:id/start', requireBotKey, asyncRoute((req, res) => {
    res.json(startBotBatch(req.params.id));
  }));

  router.post('/api/bot/report/batches/:id/rows', requireBotKey, asyncRoute((req, res) => {
    res.json(botRowResult(req.params.id, req.body || {}));
  }));

  router.post('/api/bot/report/batches/:id/finish', requireBotKey, asyncRoute((req, res) => {
    res.json(finishBotBatch(req.params.id));
  }));

  router.get('/api/bot/types/pending', requireBotKey, asyncRoute((req, res) => {
    res.json({ rows: pendingBotTypes() });
  }));

  router.post('/api/bot/types/rows', requireBotKey, asyncRoute((req, res) => {
    res.json(applyBotType(req.body || {}));
  }));

  return router;
}
