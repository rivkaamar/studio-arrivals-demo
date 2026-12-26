import express from 'express';
import { historyBuffer } from '../excel.js';
import { historyPayload } from '../history.js';
import { asyncRoute, requireManager, requireSheet, requireUser } from '../http/middleware.js';

// The studio's full history of arrivals and workshop reports. Manager only:
// secretaries keep the monthly sheet, and do not see this list.
export function historyRoutes() {
  const router = express.Router();
  const guard = [requireUser, requireSheet, requireManager];

  router.get('/api/history', ...guard, asyncRoute((req, res) => {
    res.json(historyPayload(req.studio, req.query));
  }));

  router.get('/api/history/export', ...guard, asyncRoute((req, res) => {
    const { rows } = historyPayload(req.studio, req.query);
    const buffer = historyBuffer(rows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="history.xlsx"; filename*=UTF-8''${encodeURIComponent('היסטוריה.xlsx')}`,
    );
    res.send(Buffer.from(buffer));
  }));

  return router;
}
