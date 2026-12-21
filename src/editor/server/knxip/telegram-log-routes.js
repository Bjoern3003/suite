import { attachmentHeader } from '../../../shared/core/download.js';
import { TELEGRAM_LOG_NAME } from './telegram-log.js';
import { scrubPaths } from '../../../shared/server/path-scrub.js';

export function telegramLogRoutes(app, telegramLog) {
  const fail = (res, e) => { if (!res.headersSent) res.status(500).json({ error: scrubPaths(String(e?.message ?? e)), code: 'telegramLog' }); else res.destroy(); };
  const header = (res, name) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', attachmentHeader(name));
    res.setHeader('Cache-Control', 'no-store');
  };

  app.get('/api/diagnostics/telegram-log', async (req, res) => {
    try { res.json(await telegramLog.status()); } catch (e) { fail(res, e); }
  });

  app.get('/api/diagnostics/telegram-log/file', async (req, res) => {
    try {
      if (!(await telegramLog.status()).exists) return res.status(404).json({ error: req.t('Es gibt noch kein Telegramm-Protokoll.'), code: 'noLog' });
      header(res, TELEGRAM_LOG_NAME);
      await telegramLog.writeAll(res);
      res.end();
    } catch (e) { fail(res, e); }
  });

  app.get('/api/diagnostics/telegram-log/actions', async (req, res) => {
    try {
      res.json((await telegramLog.actions()).map(({ head, ...a }) => a));
    } catch (e) { fail(res, e); }
  });

  app.get('/api/diagnostics/telegram-log/actions/:id/file', async (req, res) => {
    try {
      const entry = (await telegramLog.actions()).find((a) => a.id === req.params.id);
      if (!entry) return res.status(404).json({ error: req.t('Diese Aktion steht nicht (mehr) im Telegramm-Protokoll.'), code: 'unknownAction' });
      header(res, telegramLog.actionFileName(entry));
      await telegramLog.writeAction(entry, res);
      res.end();
    } catch (e) { fail(res, e); }
  });
}
