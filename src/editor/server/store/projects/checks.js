
import { CHARSET_IDS, ETS_CHARSET_IDS, isCharset } from '../../../../shared/core/charset.js';
import { changedCouplersBetween, withSegmentCouplers } from '../../../../shared/core/filter-table.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { isCompletionStatus, PROJECT_NUMBER_MAX } from '../../../../shared/core/project-info.js';
import { commentPlain, commentValue, isRtf } from '../../../../shared/core/rtf.js';
import { ETS5_SCHEMA, etsCaps, PROJECT_NAME_MAX } from '../../../../shared/core/schema-caps.js';
import { checkTodoAfter, checkTodoPath, checkTodoState, checkTodoText } from '../../../../shared/core/todo-edit.js';
import { findLine, findSegment, MEDIA } from '../../../../shared/core/topology.js';
import { ADDRESS_RE, NAME_MAX, RTF_MAX, StoreError, TEXT_MAX } from './base.js';

export function checkTodoDescription(value, required) {
  const r = checkTodoText(value, required);
  if (r.error) throw new StoreError(400, r.error, {}, r.params);
  return r.text;
}

export function checkTodoStatus(value, fallback) {
  const r = checkTodoState(value, fallback);
  if (r.error) throw new StoreError(400, r.error, {}, r.params);
  return r.status;
}

export function checkTodoAfterId(value) {
  const r = checkTodoAfter(value);
  if (r.error) throw new StoreError(400, r.error, {}, r.params);
  return r.after;
}

export function checkTodoObjectPath(value) {
  const r = checkTodoPath(value);
  if (r.error) throw new StoreError(400, r.error, {}, r.params);
  return r.path;
}

export const INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function checkName(name, required) {
  if (name === undefined && !required) return undefined;
  if (typeof name !== 'string' || !name.trim()) throw new StoreError(400, 'Name fehlt.');
  if (name.trim().length > NAME_MAX) throw new StoreError(400, 'Name ist zu lang (höchstens {max} Zeichen).', {}, { max: NAME_MAX });
  if (INVALID_CHARS.test(name)) throw new StoreError(400, 'Name enthält ungültige Steuerzeichen.');
  return name.trim();
}

export function checkProjectName(name, required) {
  const n = checkName(name, required);
  if (n !== undefined && n.length > PROJECT_NAME_MAX) throw new StoreError(400, 'Name ist zu lang (höchstens {max} Zeichen).', { code: 'nameTooLong' }, { max: PROJECT_NAME_MAX });
  return n;
}

export function checkXmlCharset(charset) {
  const cs = checkCharset(charset);
  if (cs !== undefined && !ETS_CHARSET_IDS.includes(cs)) {
    throw new StoreError(409, N_('Der Zeichensatz „{charset}“ gibt es in der ETS nicht – bitte einen der ETS-Zeichensätze wählen (z. B. ISO 8859-1).'), { code: 'codePage' }, { charset: cs });
  }
  return cs;
}

export function checkCharset(charset) {
  if (charset === undefined) return undefined;
  if (!isCharset(charset)) throw new StoreError(400, 'Unbekannter Zeichensatz (erlaubt: {list}).', {}, { list: CHARSET_IDS.join(', ') });
  return charset;
}

export function checkText(text) {
  if (text === undefined) return undefined;
  if (typeof text !== 'string') throw new StoreError(400, 'Beschreibung muss ein Text sein.');
  if (text.length > TEXT_MAX) throw new StoreError(400, 'Beschreibung ist zu lang (höchstens {max} Zeichen).', {}, { max: TEXT_MAX });
  if (INVALID_CHARS.test(text)) throw new StoreError(400, 'Beschreibung enthält ungültige Steuerzeichen.');
  return text;
}

export function assertComment(value) {
  if (typeof value !== 'string') throw new StoreError(400, 'Kommentar muss ein Text sein.');
  if (value.length > (isRtf(value) ? RTF_MAX : TEXT_MAX)) throw new StoreError(400, 'Kommentar ist zu lang (höchstens {max} Zeichen).', {}, { max: TEXT_MAX });
  const text = isRtf(value) ? commentPlain(value) : value;
  if (text.length > TEXT_MAX) throw new StoreError(400, 'Kommentar ist zu lang (höchstens {max} Zeichen).', {}, { max: TEXT_MAX });
  if (INVALID_CHARS.test(text)) throw new StoreError(400, 'Kommentar enthält ungültige Steuerzeichen.');
}

export function checkComment(value) {
  if (value === undefined) return undefined;
  if (value === null) return '';
  assertComment(value);
  return commentValue(value);
}

export function checkDescription(value) {
  if (value === undefined) return undefined;
  if (value === null) return '';
  if (typeof value !== 'string') throw new StoreError(400, 'Beschreibung muss ein Text sein.');
  const text = isRtf(value) ? commentPlain(value) : value;
  if (value.length > (isRtf(value) ? RTF_MAX : TEXT_MAX) || text.length > TEXT_MAX) throw new StoreError(400, 'Beschreibung ist zu lang (höchstens {max} Zeichen).', {}, { max: TEXT_MAX });
  if (INVALID_CHARS.test(text)) throw new StoreError(400, 'Beschreibung enthält ungültige Steuerzeichen.');
  return commentValue(value, { size: PROJECT_COMMENT_SIZE });
}

export function checkStatus(status) {
  if (status === undefined) return undefined;
  if (!isCompletionStatus(status)) throw new StoreError(400, 'Ungültiger Status.');
  return status;
}

export function checkProjectNumber(v) {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v !== 'string' || /[\u0000-\u001F]/.test(v) || INVALID_CHARS.test(v)) throw new StoreError(400, 'Ungültige Projekt- bzw. Vertragsnummer.');
  if (v.trim().length > PROJECT_NUMBER_MAX) throw new StoreError(400, 'Projekt- bzw. Vertragsnummer ist zu lang (höchstens {max} Zeichen).', {}, { max: PROJECT_NUMBER_MAX });
  return v.trim();
}

export function checkProjectStart(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return '';
  const t = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/.test(v) ? Date.parse(v) : NaN;
  const y = Number.isFinite(t) ? new Date(t).getUTCFullYear() : NaN;
  if (!(y >= 1900 && y <= 2999)) throw new StoreError(400, 'Ungültiger Projektstart (Datum, z. B. 2026-10-19).');
  return new Date(t).toISOString();
}

export function checkProjectEnd(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return '';
  const t = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/.test(v) ? Date.parse(v) : NaN;
  const y = Number.isFinite(t) ? new Date(t).getUTCFullYear() : NaN;
  if (!(y >= 1900 && y <= 2999)) throw new StoreError(400, 'Ungültiges Projektende (Datum, z. B. 2026-10-19).');
  return new Date(t).toISOString();
}

export const PROJECT_SCHEMA = 6;
export const PROJECT_COMMENT_SIZE = 18;

export function resetLoaded(d, ...keys) {
  if (!d.loaded || typeof d.loaded !== 'object') return false;
  let changed = false;
  for (const k of keys) if (d.loaded[k]) { delete d.loaded[k]; changed = true; }
  return changed;
}

export const CFG_RESET_CAUSES = Object.freeze({
  ipConfig: true,
  tunnelAddress: true,
  lineChange: true,
  tunnelPassword: true,
  secureTunneling: true,
  managementPassword: true,
  authenticationCode: true,
  deviceName: true,
  backboneKey: true,
  rfRetransmitter: true,
  domainAddress: true,
  multicast: true,
});
export function resetMediumConfig(d, cause) {
  if (!Object.hasOwn(CFG_RESET_CAUSES, cause)) throw new Error(`resetMediumConfig: unbekannter Auslöser ${cause}`);
  return resetLoaded(d, 'config');
}

export function checkAddress(address) {
  if (address === undefined) return undefined;
  if (address === null || address === '') return null;
  const m = typeof address === 'string' && ADDRESS_RE.exec(address);
  if (!m || +m[1] > 15 || +m[2] > 15 || +m[3] > 255) throw new StoreError(400, 'Ungültige physikalische Adresse (Bereich.Linie.Teilnehmer, z. B. 1.1.5).');
  return `${+m[1]}.${+m[2]}.${+m[3]}`;
}

export function checkMedium(medium) {
  if (medium === undefined) return undefined;
  if (!MEDIA.includes(medium)) throw new StoreError(400, 'Ungültiges Medium (erlaubt: {allowed}).', {}, { allowed: MEDIA.join(', ') });
  return medium;
}

export function checkAreaAddress(address) {
  if (address === undefined) return undefined;
  const n = typeof address === 'string' && /^\d{1,2}$/.test(address) ? +address : address;
  if (!Number.isInteger(n) || n < 0 || n > 15) throw new StoreError(400, 'Ungültige Bereichsadresse (0–15).');
  return n;
}

export function checkLineAddress(address, area) {
  if (address === undefined) return undefined;
  if (Number.isInteger(address) || (typeof address === 'string' && /^\d{1,2}$/.test(address))) address = `${area}.${+address}`;
  const m = typeof address === 'string' && /^(\d{1,2})\.(\d{1,2})$/.exec(address);
  if (!m || +m[1] > 15 || +m[2] < 1 || +m[2] > 15) throw new StoreError(400, 'Ungültige Linienadresse (Bereich.Linie, Linie 1–15, z. B. 1.2).');
  return `${+m[1]}.${+m[2]}`;
}

export function checkSegmentNumber(number) {
  const n = typeof number === 'string' && /^\d{1,3}$/.test(number) ? +number : number;
  if (!Number.isInteger(n) || n < 1 || n > 127) throw new StoreError(400, 'Ungültige Segmentnummer (1–127).');
  return n;
}

export function requireSegments(p) {
  if (!etsCaps(p.etsSchema).segments) throw new StoreError(409, N_('Segmente gibt es erst ab Schema 21 (ETS6). Dieses Projekt hat Schema {schema}; mit „Schema anheben …“ anheben, um Segmente zu nutzen.'), { code: 'segmentSchema' }, { schema: p.etsSchema });
}

export function checkDeviceSegment(p, line, segment) {
  if (segment === undefined) return undefined;
  if (segment === null || segment === '' || segment === 0) return null;
  const n = checkSegmentNumber(segment);
  requireSegments(p);
  if (!line) throw new StoreError(400, 'Ein Segment braucht eine Linie.');
  if (!findSegment(findLine(p.topology, line), n)) throw new StoreError(404, 'Segment nicht gefunden.');
  return n;
}

export function checkLineTarget(line) {
  const m = typeof line === 'string' && /^(\d{1,2})\.(\d{1,2})$/.exec(line);
  if (!m || +m[1] > 15 || +m[2] > 15) throw new StoreError(400, 'Ungültige Linie (Bereich.Linie, z. B. 1.1).');
  return `${+m[1]}.${+m[2]}`;
}

export function checkNumber(number) {
  if (number === undefined) return undefined;
  if (typeof number !== 'string') throw new StoreError(400, 'Nummer muss ein Text sein.');
  if (number.trim().length > NAME_MAX) throw new StoreError(400, 'Nummer ist zu lang (höchstens {max} Zeichen).', {}, { max: NAME_MAX });
  return number.trim();
}

export function checkIndex(index, length) {
  if (index === undefined) return undefined;
  if (!Number.isInteger(index) || index < 0) throw new StoreError(400, 'Ungültige Position.');
  return Math.min(index, length);
}

export const KEEP = (s) => s;
export const validEtsSchema = (v) => Number.isInteger(v) && (v >= ETS5_SCHEMA || [12, 13, 14].includes(v));

export function resetCouplerGroups(before, p, { segmentCouplers = null } = {}) {
  try {
    if (!before?.devices?.some((d) => d.loaded?.groups)) return [];
    const ids = changedCouplersBetween(withSegmentCouplers(before, segmentCouplers?.(before)), withSegmentCouplers(p, segmentCouplers?.(p)));
    for (const d of p.devices) {
      if (!ids.includes(d.id)) continue;
      d.loaded = { ...d.loaded };
      resetLoaded(d, 'groups');
    }
    return ids;
  } catch (e) {
    console.warn(`Programmierstatus der Koppler konnte nicht geprüft werden (${e?.message ?? e}) – gespeichert wird trotzdem.`);
    return [];
  }
}
