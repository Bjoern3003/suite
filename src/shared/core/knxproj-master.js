import { N_ } from './i18n.js';

export const MASTER_MAX_BYTES = 5 * 1024 * 1024;
export const MASTER_TIMEOUT_MS = 15000;
export const MASTER_SCHEMAS = Object.freeze([10, 12, 13, 14, 20, 21, 22, 23]);
export const masterUrl = (schema) => `https://update.knx.org/data/XML/project-${Number(schema)}/knx_master.xml`;

const HEAD = 6000;
const toText = (x, n = HEAD) => (typeof x === 'string' ? x.slice(0, n) : new TextDecoder('utf-8').decode(x.subarray(0, n))).replace(/^﻿/, '');

export function schemaOf(xml) {
  const m = /<KNX\s[^>]*?\bxmlns="http:\/\/knx\.org\/xml\/project\/(\d+)"/.exec(toText(xml));
  return m ? Number(m[1]) : null;
}

export function etsSchemaOf(version) {
  const v = Number(version);
  if (version === null || version === undefined || version === '' || !Number.isInteger(v) || v < 1) return null;
  return v;
}

export function masterInfo(xml) {
  const head = toText(xml);
  const schema = schemaOf(head);
  const m = /<MasterData\s[^>]*?\bVersion="(\d+)"/.exec(head);
  return schema && m ? { schema, version: Number(m[1]) } : null;
}

export function chooseMaster(list, schema) {
  let best = null;
  for (const m of list ?? []) {
    if (!m?.info || m.info.schema !== schema) continue;
    if (!best || m.info.version > best.info.version) best = m;
  }
  return best;
}

export function otherMaster(list, schema) {
  const all = (list ?? []).filter((m) => m?.info);
  const pick = (arr, byDist) => arr.sort((a, b) => byDist(a) - byDist(b) || b.info.version - a.info.version)[0] ?? null;
  return pick(all.filter((m) => m.info.schema < schema), (m) => schema - m.info.schema) ?? pick(all.filter((m) => m.info.schema > schema), (m) => m.info.schema - schema);
}

export function checkMaster(bytes, schema = null) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return { ok: false, reason: 'empty' };
  if (bytes.length > MASTER_MAX_BYTES) return { ok: false, reason: 'tooLarge' };
  const info = masterInfo(bytes);
  if (!info) return { ok: false, reason: 'notMaster' };
  if (schema !== null && info.schema !== Number(schema)) return { ok: false, reason: 'wrongSchema' };
  if (!/<\/KNX>\s*$/.test(new TextDecoder('utf-8').decode(bytes.subarray(Math.max(0, bytes.length - 200))))) return { ok: false, reason: 'truncated' };
  return { ok: true, info };
}

export async function readLimited(res, max = MASTER_MAX_BYTES) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (declared > max) throw new Error('tooLarge');
  if (!res.body?.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > max) throw new Error('tooLarge');
    return buf;
  }
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { try { await reader.cancel(); } catch { } throw new Error('tooLarge'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function masterWarning(code, params = null) {
  const text = {
    masterMissing: N_('Keine Stammdaten (knx_master.xml) im Projektkatalog – Datei ohne Stammdaten exportiert.'),
    masterSchema: N_('Keine Stammdaten (knx_master.xml) für Schema {schema} verfügbar (vorhanden sind nur andere Schemata) – Datei ohne Stammdaten exportiert, um keine Schemata zu mischen.'),
    masterDownloaded: N_('Offizielle Stammdaten (knx_master.xml) für Schema {schema}, Version {version}, von update.knx.org heruntergeladen und zwischengespeichert.'),
    masterFallback: N_('Offizielle Stammdaten für Schema {schema} nicht abrufbar ({reason}) – Stammdaten gleichen Schemas aus den Produktdaten verwendet (Version {version}).'),
  }[code];
  return { code, text, params };
}

export function masterCheckText(reason) {
  const texts = {
    empty: N_('Die Datei ist leer.'),
    tooLarge: N_('Die Datei ist größer als erlaubt (höchstens {max} MB).'),
    notMaster: N_('Das ist keine knx_master.xml (Wurzel KNX mit Namensraum …/project/<Schema> und MasterData fehlen).'),
    wrongSchema: N_('Die Datei gehört zu einem anderen Schema als erwartet.'),
    truncated: N_('Die Datei ist abgeschnitten (das Ende </KNX> fehlt).'),
    notPublic: N_('Das ist kein öffentlicher Master (Version 0).'),
    notWellFormed: N_('Die Datei ist kein wohlgeformtes XML (beschädigt).'),
  };
  return { text: texts[reason] ?? texts.notMaster, params: reason === 'tooLarge' ? { max: MASTER_MAX_BYTES / (1024 * 1024) } : null };
}

export const isPublicMaster = (info) => Number.isFinite(Number(info?.version)) && Number(info.version) > 0;

export function checkPublicMaster(bytes, schema = null) {
  const r = checkMaster(bytes, schema);
  return r.ok && !isPublicMaster(r.info) ? { ok: false, reason: 'notPublic' } : r;
}

export const LOAD_FAILED_STATUS = 500;
export function masterLoadFailure({ reason, schema, version = null, currentVersion = null } = {}) {
  if (reason === 'older') {
    return { status: 409, code: 'older', text: N_('Für Schema {schema} ist bereits eine neuere Version vorhanden ({currentVersion}); im Internet liegt Version {version}.'), params: { schema: String(schema), currentVersion: String(currentVersion), version: String(version) }, extra: { reason: 'older', schema, version, currentVersion } };
  }
  const r = String(reason ?? '');
  const p = { schema: String(schema) };
  let kind;
  let text;
  const http = /^HTTP (\d{3})$/.exec(r);
  if (r === 'offline') { kind = 'offline'; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Der Abruf aus dem Internet ist nicht möglich (kein Netzzugang oder abgeschaltet) – der vorhandene Stand bleibt unverändert.'); }
  else if (r === 'timeout') { kind = 'timeout'; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Zeitüberschreitung beim Abruf – der vorhandene Stand bleibt unverändert.'); }
  else if (http) { kind = 'http'; p.status = http[1]; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Der Server antwortete mit HTTP {status} – der vorhandene Stand bleibt unverändert.'); }
  else if (r === 'no https') { kind = 'noHttps'; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Die Weiterleitung führt nicht auf eine https-Adresse – der vorhandene Stand bleibt unverändert.'); }
  else if (r === 'write') { kind = 'write'; text = N_('Der Master für Schema {schema} konnte nicht in den Zwischenspeicher geschrieben werden – der vorhandene Stand bleibt unverändert.'); }
  else if (['empty', 'tooLarge', 'notMaster', 'wrongSchema', 'truncated', 'notPublic', 'notWellFormed'].includes(r)) { kind = 'invalid'; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Die Antwort des Servers ist kein gültiger, öffentlicher Master – der vorhandene Stand bleibt unverändert.'); }
  else { kind = 'network'; text = N_('Der Master für Schema {schema} konnte nicht geladen werden: Netzwerkfehler beim Abruf – der vorhandene Stand bleibt unverändert.'); }
  return { status: LOAD_FAILED_STATUS, code: 'loadFailed', text, params: p, extra: { reason: kind } };
}
