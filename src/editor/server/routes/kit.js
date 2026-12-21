import crypto from 'node:crypto';
import { StoreError } from '../store/projects.js';
import { windowIdOf } from '../store/projects/edit-lock.js';
import { cleanMeta } from '../operations.js';

export const NO_CACHE = 'no-cache';

export const windowOf = (req) => windowIdOf(req.get('X-OpenKNX-Window'));
export const pageOf = (req) => windowIdOf(req.get('X-OpenKNX-Page'));
export const opOf = (req) => windowIdOf(req.get('X-OpenKNX-Op'));

export const jobTag = (req, { scope, project = null, device = null, meta = {} }) => ({ scope, window: windowOf(req), project, device, meta: { ...cleanMeta(req.body?.meta), ...meta } });
export const jobWish = (req) => req.body?.job;

export const CONTENT_HEADERS = { 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' };

export function sendError(req, res, e) {
  if (e instanceof RequestAborted) return undefined;
  if (e instanceof StoreError) return res.status(e.status).json({ error: e.translate(req.t), ...e.deviceParts(req.t), ...e.extra });
  console.error(e);
  return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
}

export function sendConditionalJson(req, res, data) {
  const body = JSON.stringify(data);
  const etag = `W/"${crypto.createHash('sha1').update(body).digest('base64url')}"`;
  res.set('ETag', etag);
  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').some((x) => x.trim() === etag)) return res.status(304).end();
  return res.type('json').send(body);
}
export class RequestAborted extends Error {
  constructor() { super('request aborted'); }
}
export const handle = (fn) => (req, res) => {
  try {
    const r = fn(req, res);
    if (r && typeof r.then === 'function') r.then(undefined, (e) => { if (!res.headersSent) sendError(req, res, e); else console.error(e); });
  } catch (e) { sendError(req, res, e); }
};
