import express from 'express';
import { createI18n, N_ } from '../../../shared/core/i18n.js';
import { BusError } from './bus.js';
import { OnlineError, ONLINE_MODES, HEARTBEAT_MS } from './online.js';
import { ONLINE_CAP_PATH } from '../online-cap-path.js';
import { publicPrefix } from '../gateway.js';

const JOBS = '/api/diagnostics/device/online/jobs';
const EFFECT_LIMIT = '8mb';
const TOKEN_MAX = 200;

const TEXT = {
  unauthorized: N_('Die Online-Sitzung ist unbekannt oder abgelaufen.'),
  ended: N_('Die Online-Sitzung wurde beendet.'),
  invalid: N_('Ungültiger Online-Aufruf.'),
  unsupportedMedia: N_('Nur Text (Content-Type text/plain) wird angenommen.'),
  forbiddenOrigin: N_('Unzulässiger Ursprung der Anfrage'),
  forbiddenOp: N_('Dieser Online-Aufruf ist nicht erlaubt.'),
  unsupported: N_('Dieser Online-Aufruf wird noch nicht unterstützt.'),
  notConnected: N_('Es besteht keine Verbindung zum Gerät – bitte zuerst verbinden.'),
  forbiddenTarget: N_('Auf das Objekt {object} (Eigenschaft {pid}) darf ein Skript nicht zugreifen.'),
  forbiddenTargetType: N_('Der Typ des Objekts {object} ist nicht lesbar – der Zugriff ist gesperrt.'),
  frameTooLong: N_('Die Daten passen in keinen Rahmen (höchstens {max} Oktette).'),
  rateLimit: N_('Zu viele Online-Aufrufe in kurzer Zeit.'),
  noReply: N_('Das Gerät antwortet nicht.'),
  closed: N_('Das Gerät hat die Verbindung beendet.'),
  connectionLost: N_('Die Verbindung zum Gerät ist verloren gegangen.'),
  refused: N_('Das Gerät hat den Aufruf abgelehnt.'),
  busError: N_('Fehler bei der Verbindung zum Bus ({detail}).'),
  wrongDevice: N_('Das Gerät an dieser Adresse ist ein anderes als im Projekt (Maske {found}, erwartet {expected}).'),
  secureUnsupported: N_('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
  secureNoSync: N_('Das Gerät antwortet nicht auf den gesicherten Zugriff – der Tool Key des Projekts passt nicht. Bitte das Gerät in den Werkszustand zurücksetzen oder das Projekt prüfen.'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt nur {apdu} Oktette je Telegramm; für KNX Secure sind mindestens {minimum} nötig.'),
  connectionLessUnsupported: N_('Verbindungslose Online-Zugriffe werden noch nicht unterstützt.'),
  busy: N_('Es läuft bereits eine Online-Funktion.'),
  none: N_('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
  busmonitorActive: N_('Der Busmonitor läuft – bitte erst anhalten.'),
  effectNumber: N_('Die Nummer des Schreibzugriffs passt nicht zur Online-Sitzung.'),
  tooLarge: N_('Die Wirkung des Schreibzugriffs ist zu groß.'),
  internal: N_('Interner Fehler.'),
};

const publicExtra = (extra = {}) => Object.fromEntries(Object.entries(extra).filter(([, v]) => Number.isFinite(v) || (typeof v === 'string' && v.length <= 40)));

export function onlineRoutes(app, { online, onlineTarget, busFailure, editGuard = null }) {
  const json = express.json({ limit: '1kb', type: 'application/json' });
  const bodyOf = (req) => (req.body && typeof req.body === 'object' ? req.body : {});
  const gone = (req, res) => res.status(404).json({ error: req.t(N_('Auftrag nicht gefunden.')), code: 'notFound' });

  const fail = (req, res, e) => {
    if (e instanceof OnlineError) {
      const extra = publicExtra(e.extra);
      return res.status(e.status).json({ error: req.t(TEXT[e.code] ?? TEXT.internal, extra), code: e.code, ...extra });
    }
    if (typeof e?.translate === 'function' && Number.isInteger(e.status)) return res.status(e.status).json({ error: e.translate(req.t), ...e.extra });
    if (e instanceof BusError) {
      const known = busFailure?.(req, e);
      if (known) return res.status(known.status).json({ error: known.error, code: known.code, ...(known.detail !== undefined && { detail: known.detail }) });
      return res.status(e.code === 'timeout' ? 504 : 502).json({ error: req.t(TEXT.busError, { detail: e.detail || e.code }), code: e.code });
    }
    console.error(e);
    return res.status(500).json({ error: req.t(TEXT.internal), code: 'internal' });
  };

  app.post(JOBS, json, async (req, res) => {
    const b = bodyOf(req);
    try {
      if (typeof b.project !== 'string' || !b.project || b.project.length > 200 || typeof b.device !== 'string' || !b.device || b.device.length > 200) throw new OnlineError(400, 'invalid');
      const mode = b.mode === undefined ? 'ConnectionOriented' : b.mode;
      if (!ONLINE_MODES.includes(mode)) throw new OnlineError(400, 'invalid');
      editGuard?.(req, b.project);
      const { address, mask = null } = onlineTarget(b.project, b.device);
      const s = await online.start({ project: b.project, address, mode, mask });
      res.status(201).set('Cache-Control', 'no-store').json({ jobId: s.id, token: s.token, endpoint: `${publicPrefix(req)}${ONLINE_CAP_PATH}`, ttlMs: online.timing.ttlMs, heartbeatMs: HEARTBEAT_MS, address, source: s.source });
    } catch (e) { fail(req, res, e); }
  });
  app.get(`${JOBS}/:job`, (req, res) => {
    const s = online.get(req.params.job);
    if (!s) return gone(req, res);
    res.json(online.view(s));
  });
  app.post(`${JOBS}/:job/heartbeat`, (req, res) => {
    const s = online.heartbeat(req.params.job);
    if (!s) return gone(req, res);
    res.set('Cache-Control', 'no-store').json(online.view(s));
  });
  app.post(`${JOBS}/:job/cancel`, (req, res) => {
    const s = online.cancel(req.params.job);
    if (!s) return gone(req, res);
    res.json(online.view(s));
  });
  const effectJson = express.json({ limit: EFFECT_LIMIT, type: 'application/json' });
  app.post(`${JOBS}/:job/effects/:n`, (req, res, next) => (online.get(req.params.job) ? next() : gone(req, res)),
    (req, res, next) => effectJson(req, res, (e) => (e ? fail(req, res, e.type === 'entity.too.large' ? new OnlineError(413, 'tooLarge') : new OnlineError(400, 'invalid')) : next())),
    (req, res) => {
      try {
        const n = /^[1-9]\d{0,8}$/.test(req.params.n) ? Number(req.params.n) : NaN;
        if (!Number.isInteger(n) || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new OnlineError(400, 'invalid');
        if (!online.effect(req.params.job, n, req.body)) return gone(req, res);
        res.set('Cache-Control', 'no-store').json({ ok: true });
      } catch (e) { fail(req, res, e); }
    });
  app.delete(`${JOBS}/:job`, async (req, res) => {
    const s = await online.end(req.params.job);
    if (!s) return gone(req, res);
    res.json(online.view(s));
  });

  const text = express.text({ type: () => true, limit: '64kb' });
  const COMMON = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  app.post(ONLINE_CAP_PATH, text, async (req, res) => {
    const send = (status, body, cors = true) => res.status(status).set({ ...COMMON, ...(cors && { 'Access-Control-Allow-Origin': 'null', Vary: 'Origin' }) }).json(body);
    let lang = null;
    const refuse = (e) => {
      const t = lang ? createI18n(lang).t : req.t;
      const code = e instanceof OnlineError ? e.code : 'internal';
      const extra = e instanceof OnlineError ? publicExtra(e.extra) : {};
      const key = code === 'forbiddenTarget' && extra.reason === 'objectType' ? 'forbiddenTargetType' : code;
      return send(e instanceof OnlineError ? e.status : 500, { error: code, message: t(TEXT[key] ?? TEXT.internal, extra), ...extra }, code !== 'forbiddenOrigin' && code !== 'unauthorized');
    };
    try {
      if (req.headers.origin !== 'null') throw new OnlineError(403, 'forbiddenOrigin');
      if (typeof req.body !== 'string') throw new OnlineError(401, 'unauthorized');
      const nl = req.body.indexOf('\n');
      const token = (nl < 0 ? req.body : req.body.slice(0, nl)).trim();
      let msg;
      try { msg = JSON.parse(nl < 0 ? '' : req.body.slice(nl + 1)); } catch { msg = undefined; }
      if (msg && typeof msg === 'object' && (msg.lang === 'en' || msg.lang === 'de')) lang = msg.lang;
      if (!token || token.length > TOKEN_MAX || !online.knows(token)) throw new OnlineError(401, 'unauthorized');
      if (!/^text\/plain\s*(;|$)/i.test(String(req.headers['content-type'] ?? ''))) throw new OnlineError(415, 'unsupportedMedia');
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.op !== 'string') throw new OnlineError(400, 'invalid');
      const args = msg.args === undefined ? [] : msg.args;
      if (!Array.isArray(args)) throw new OnlineError(400, 'invalid');
      const result = await online.call(token, msg.op, args);
      send(200, { ok: true, ...result });
    } catch (e) {
      if (!(e instanceof OnlineError)) console.error(e);
      refuse(e);
    }
  });
}
