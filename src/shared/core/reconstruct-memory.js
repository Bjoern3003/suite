import { N_ } from './i18n.js';
import { initialValues, restoreValues } from './logic.js';
import { visibleComs } from './upgrade.js';
import { startValues } from './start-values.js';
import { reconstructMode, applyParams } from './memory.js';
import { decodeMemoryDetailed, changedValues, propertyUsage, propertySegId, PROPERTY_KEY_RE, propertyKeyMapper } from './memory-export.js';
import { overwrittenParams, deviceOfImage } from './load-overwrite.js';

export const IMAGE_VERSION = 1;

const OBJECT_MASKS = new Set([0x07b0, 0x17b0, 0x27b0, 0x57b0]);
const COUPLER_MASKS = new Set([0x0900, 0x0910, 0x0911, 0x0912, 0x091a, 0x2920]);
const NO_PROPERTIES = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x1012, 0x1013, 0x3012, 0x4012]);
const MAPPED_MASKS = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x1012, 0x1013, 0x3012, 0x4012, 0x0020, 0x0021, 0x0025, 0x0700, 0x0701, 0x0705, 0x2705, 0x5705]);

export const readStyle = (mask) => (OBJECT_MASKS.has(mask) ? 'objects' : MAPPED_MASKS.has(mask) || COUPLER_MASKS.has(mask) ? 'mapped' : null);
export const isCouplerMask = (mask) => COUPLER_MASKS.has(mask);

export function modelMask(model) {
  const m = /^MV-([0-9A-F]{4})$/i.exec(String(model?.mask ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
}

export const OBJECT_TYPES = { address: 1, association: 2, application: 3, groupObject: 9 };
export const DEFAULT_OBJECTS = { address: 1, association: 2, application: 4 };

export const READ_ERRORS = {
  unsupportedMask: N_('Die Maskenversion {mask} wird nicht ausgelesen.'),
  unknownMask: N_('Die Maskenversion des Geräts ist unbekannt.'),
  noApplication: N_('Die Applikation enthält keine Angaben zum Speicher des Geräts.'),
  notLoaded: N_('Im Gerät ist keine Applikation geladen.'),
  appMismatch: N_('Im Gerät ist Applikation {found} geladen, im Projekt {expected}.'),
  noAccess: N_('Das Gerät verweigert das Lesen des Speichers (Leseschutz) oder der Bereich ist nicht lesbar.'),
  noReply: N_('Das Gerät antwortet nicht.'),
  closed: N_('Das Gerät hat die Verbindung beendet.'),
  blockTooLong: N_('Der Leseblock ist länger, als die Telegrammlänge des Wegs zum Gerät erlaubt.'),
  noTableRef: N_('Das Gerät nennt die Lage der Tabelle nicht (PID_TABLE_REFERENCE fehlt).'),
  tableInvalid: N_('Die Tabelle im Gerät ist leer oder ungültig.'),
  noTables: N_('Die Applikation nennt die Lage der Tabellen nicht.'),
  noAddress: N_('Der Speicherbereich hat keine feste Adresse.'),
  noProperties: N_('Das Gerät kennt keine Eigenschaften (Parameter in Eigenschaften nicht lesbar).'),
  noProperty: N_('Die Eigenschaft fehlt im Gerät.'),
  noObject: N_('Das Objekt der Eigenschaft fehlt im Gerät.'),
  secureNoSync: N_('Das Gerät antwortet nicht auf den gesicherten Zugriff – der Tool Key des Projekts passt nicht. Bitte das Gerät in den Werkszustand zurücksetzen oder das Projekt prüfen.'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt nur {apdu} Oktette je Telegramm; für KNX Secure sind mindestens {minimum} nötig.'),
  secureUnsupported: N_('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
  nothingToRead: N_('Es gibt nichts zu lesen: Die Parameter sind abgewählt und die Applikation nennt keine Tabellen.'),
};

export class DeviceReadError extends Error {
  constructor(code, detail = '', params = {}) { super(detail || code); this.name = 'DeviceReadError'; this.code = code; this.detail = detail; this.params = params; }
}

export const toHex = (bytes) => Array.from(bytes ?? [], (b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(text) {
  const s = String(text ?? '');
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const MERGE_GAP = 11;

function parameterRanges(model, heads = []) {
  const typeOfPid = {};
  for (const p of Object.values(model.params ?? {})) typeOfPid[p.pid] ??= p.type;
  const bySeg = new Map();
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    if (!mem.seg) continue;
    const size = model.types?.[typeOfPid[pid]]?.size ?? 0;
    if (!size) continue;
    const list = bySeg.get(mem.seg) ?? [];
    list.push([mem.bit >> 3, ((mem.bit + size - 1) >> 3) + 1]);
    bySeg.set(mem.seg, list);
  }
  for (const h of heads) bySeg.get(h.seg)?.push([h.offset, h.offset + 1]);
  const out = new Map();
  for (const [seg, list] of bySeg) {
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [];
    for (const [from, to] of list) {
      const last = merged[merged.length - 1];
      if (last && from <= last[1] + MERGE_GAP) last[1] = Math.max(last[1], to);
      else merged.push([from, to]);
    }
    out.set(seg, merged);
  }
  return out;
}

export function memoryPlan(model, { mask = null, params = true } = {}) {
  const m = Number.isInteger(mask) ? mask : modelMask(model);
  if (m === null) return { ok: false, code: 'unknownMask', params: {} };
  const style = readStyle(m);
  if (!style) return { ok: false, code: 'unsupportedMask', params: { mask: m.toString(16).toUpperCase().padStart(4, '0') } };
  const t0 = model.tables ?? {};
  const heads = style === 'mapped' && !isCouplerMask(m) ? [t0.address, t0.association, t0.comObject].filter((x) => x?.seg).map((x) => ({ seg: x.seg, offset: x.offset ?? 0 })) : [];
  const ranges = parameterRanges(model, heads);
  const segs = new Map((model.segments ?? []).map((s) => [s.id, s]));
  const segments = [];
  const skipped = [];
  for (const [id, list] of ranges) {
    const s = segs.get(id);
    if (!s) continue;
    const usable = style === 'mapped' ? s.address !== null && s.address !== undefined : s.kind === 'RelativeSegment' && Number.isInteger(s.lsm);
    if (!usable) { skipped.push({ id, code: 'noAddress' }); continue; }
    const clipped = list.map(([from, to]) => [from, Math.min(to, s.size)]).filter(([from, to]) => to > from);
    if (!clipped.length) continue;
    segments.push({ id, name: s.name ?? '', kind: s.kind, size: s.size, address: s.address ?? null, object: s.lsm ?? null, ranges: clipped, bytes: clipped.reduce((n, [a, b]) => n + (b - a), 0) });
  }
  let tables = null;
  const t = model.tables ?? {};
  const coupler = isCouplerMask(m);
  let properties = propertyUsage(model);
  if (NO_PROPERTIES.has(m) && properties.length) { skipped.push({ id: properties[0].key, code: 'noProperties' }); properties = []; }
  if (coupler) tables = null;
  else if (style === 'mapped') {
    const at = (x) => {
      const seg = x?.seg ? segs.get(x.seg) : null;
      return seg && seg.address !== null && seg.address !== undefined ? { base: seg.address + (x.offset ?? 0), max: x.max ?? 0 } : null;
    };
    const address = at(t.address);
    const association = at(t.association);
    if (address && association) tables = { address, association };
  } else {
    tables = { address: { object: DEFAULT_OBJECTS.address, max: t.address?.max ?? 0 }, association: { object: DEFAULT_OBJECTS.association, max: t.association?.max ?? 0 } };
  }
  const application = segments.find((s) => s.object !== null)?.object ?? DEFAULT_OBJECTS.application;
  if (!params) { segments.length = 0; skipped.length = 0; properties = []; }
  const bytes = segments.reduce((n, s) => n + s.bytes, 0) + properties.reduce((n, p) => n + p.bytes, 0);
  if (!params && !tables) return { ok: false, code: 'nothingToRead', params: {} };
  if (!segments.length && !tables && !properties.length) return { ok: false, code: skipped.length ? skipped[0].code === 'noProperties' ? 'noProperties' : 'noAddress' : !coupler && (t.address || t.association) ? 'noTables' : 'noApplication', params: {} };
  return { ok: true, style, mask: m, coupler, segments, properties, tables, skipped, bytes, objects: { ...DEFAULT_OBJECTS, application } };
}

const u16 = (b, i) => (b[i] << 8) | b[i + 1];

export function decodeAddressTable(bytes, style) {
  const b = bytes ?? new Uint8Array(0);
  if (style === 'objects') {
    const n = b.length >= 2 ? u16(b, 0) : 0;
    const gas = [];
    for (let i = 1; i <= n && 2 * i + 1 < b.length; i++) gas.push(u16(b, 2 * i));
    return { ia: null, gas };
  }
  const len = b.length ? b[0] : 0;
  const gas = [];
  for (let i = 1; i < len && 1 + 2 * i + 1 < b.length; i++) gas.push(u16(b, 1 + 2 * i));
  return { ia: len >= 1 && b.length >= 3 ? u16(b, 1) : null, gas };
}

export function decodeAssociationTable(bytes, style, format = 1) {
  const b = bytes ?? new Uint8Array(0);
  const out = [];
  if (style === 'mapped') {
    const n = b.length ? b[0] : 0;
    for (let i = 0; i < n && 1 + 2 * i + 1 < b.length; i++) out.push({ index: i, tsap: b[1 + 2 * i], asap: b[2 + 2 * i] });
    return out;
  }
  const n = b.length >= 2 ? u16(b, 0) : 0;
  const w = format === 0 ? 2 : 4;
  for (let i = 0; i < n && 2 + w * i + w - 1 < b.length; i++) {
    const at = 2 + w * i;
    out.push(format === 0 ? { index: i, tsap: b[at], asap: b[at + 1] } : { index: i, tsap: u16(b, at), asap: u16(b, at + 2) });
  }
  return out;
}

function plausible(entries, gaCount) {
  if (!entries.length) return true;
  let good = 0;
  for (const e of entries) if (e.tsap >= 1 && e.tsap <= gaCount && e.asap >= 1 && e.asap < 4096) good++;
  return good >= Math.ceil(entries.length * 0.9);
}

const unusedTsap = (tsap, style) => tsap === 0 || (style === 'mapped' ? tsap >= 0xfd : tsap >= 0xfffd);

function slotLayout(assocs) {
  if (assocs.slice(0, 3).every((a, i) => a.asap === i)) return true;
  if (assocs.some((a) => a.tsap === 0xfe && a.asap === a.index)) return true;
  if (assocs.every((a, i) => i === 0 || a.asap >= assocs[i - 1].asap)) return false;
  return assocs.length >= 3 && assocs.filter((a) => a.asap === a.index).length * 2 >= assocs.length;
}

export function linksOfTables({ gas, assocs, style }) {
  const slots = style === 'mapped' && slotLayout(assocs ?? []);
  const byAsap = new Map();
  for (const a of assocs ?? []) {
    if (unusedTsap(a.tsap, style) || a.tsap > gas.length || (style === 'objects' && !a.asap)) continue;
    const ga = gas[a.tsap - 1];
    if (!ga || ga === 0xffff) continue;
    const e = byAsap.get(a.asap) ?? { asap: a.asap, list: [], send: null };
    const sends = slots ? a.index === a.asap : e.list.length === 0;
    if (sends && e.send === null) e.send = ga;
    if (!e.list.includes(ga)) e.list.push(ga);
    byAsap.set(a.asap, e);
  }
  return [...byAsap.values()].sort((x, y) => x.asap - y.asap).map((e) => ({ asap: e.asap, send: e.send, gas: e.send === null ? e.list : [e.send, ...e.list.filter((g) => g !== e.send)] }));
}

export function decodeImageTables(image) {
  const t = image?.tables;
  if (!t || !t.address || !t.association) return null;
  const style = image.style;
  const addr = decodeAddressTable(fromHex(t.address.hex), style);
  const issues = [];
  if (addr.gas.some((g) => g === 0xffff || g === 0)) issues.push('tableInvalid');
  let format = t.association.format ?? 1;
  let assocs = decodeAssociationTable(fromHex(t.association.hex), style, format);
  if (style === 'objects' && !plausible(assocs, addr.gas.length)) {
    const alt = decodeAssociationTable(fromHex(t.association.hex), style, format === 1 ? 0 : 1);
    if (plausible(alt, addr.gas.length)) { assocs = alt; format = format === 1 ? 0 : 1; }
  }
  if (!plausible(assocs, addr.gas.length) && style === 'objects') issues.push('tableInvalid');
  if (issues.includes('tableInvalid')) return { gas: addr.gas.filter((g) => g && g !== 0xffff), links: [], ia: addr.ia, issues, format };
  const used = assocs.filter((a) => !unusedTsap(a.tsap, style));
  if (used.length >= 2 && used.filter((a) => a.tsap > addr.gas.length).length * 2 > used.length) return { gas: addr.gas, links: [], ia: addr.ia, issues: [...issues, 'assocUnprogrammed'], format };
  return { gas: addr.gas, links: linksOfTables({ gas: addr.gas, assocs, style }), ia: addr.ia, issues, format };
}

export function comKeyByNumber(model, values) {
  const visible = visibleComs(model, values);
  const byNumber = new Map();
  for (const [key, v] of visible) if (!byNumber.has(v.com.number)) byNumber.set(v.com.number, key.replace(/^_/, ''));
  const pre = `${model.id}_`;
  for (const c of Object.values(model.coms ?? {})) {
    if (!byNumber.has(c.number) && typeof c.oid === 'string' && c.oid.startsWith(pre)) byNumber.set(c.number, c.oid.slice(pre.length));
  }
  return (asap) => byNumber.get(asap) ?? null;
}

export function imageBlocks(image) {
  const props = (image?.properties ?? []).map((p) => ({ id: propertySegId(p.key), bytes: fromHex(p.data) }));
  return [...(image?.segments ?? []).map((s) => ({ id: s.id, bytes: fromHex(s.data) })), ...props].filter((b) => b.bytes);
}

function tableCounts(image) {
  const t = image?.tables;
  if (image?.style !== 'mapped' || !t?.address?.hex || !t?.association?.hex) return {};
  return { address: decodeAddressTable(fromHex(t.address.hex), 'mapped').gas.length, association: decodeAssociationTable(fromHex(t.association.hex), 'mapped').length };
}

export function reconstructValues(model, image, { saved = {}, defaults = initialValues(model), charset, linked = null, onProgress = null, params: apply, calc = null, hasAp2 = null, counts = null, mask = null, overwritten = null } = {}) {
  if (!applyParams(model, apply)) {
    const values = restoreValues(model, saved, { base: defaults });
    return { saved: changedValues(model, values, defaults), values, params: 0, changed: 0, refs: new Set(), ambiguous: 0, invalid: 0, invalidItems: [], unstable: null, candidates: 0, unread: 0, overwritten: 0, rounds: 0, inferred: 0, skipped: reconstructMode(model) === 'no' ? 'notReconstructable' : 'deselected' };
  }
  const keyOf = image?.properties?.length ? propertyKeyMapper(model) : null;
  const blocks = imageBlocks(keyOf ? { ...image, properties: image.properties.map((p) => ({ ...p, key: keyOf(p.key) })) } : image);
  const devMask = Number.isInteger(mask) ? mask : Number.isInteger(image?.mask) ? image.mask : null;
  const lost = overwritten ?? new Set(overwrittenParams(model, memoryPlan(model, { mask: devMask }), { hasAp2, counts: { ...tableCounts(image), ...counts }, device: deviceOfImage(image, blocks) }).keys());
  const det = decodeMemoryDetailed(model, blocks, { overwritten: lost, defaults, keep: restoreValues(model, saved, { base: defaults }), skipOverlaps: true, infer: true, linked, start: startValues(model, { defaults }).saved, onProgress, calc, ...(charset ? { charset } : {}) });
  const values = restoreValues(model, det.saved, { base: defaults });
  return {
    saved: changedValues(model, values, defaults), values, params: det.read.size, changed: Object.keys(det.saved).length, refs: det.refs, ambiguous: det.ambiguous.size, unstable: det.unstable,
    invalid: det.invalid.length, invalidItems: det.invalid.map((x) => ({ ref: x.ref, name: model.params?.[x.ref]?.text ?? '', value: x.raw })),
    candidates: det.candidates, unread: Math.max(0, det.candidates - det.read.size - det.ambiguous.size - det.invalid.length - det.overwritten.size), overwritten: det.overwritten.size, rounds: det.rounds, inferred: det.inferred,
  };
}

export function imageOfOkxmem(file, model) {
  const known = new Map((model.segments ?? []).map((s) => [s.id, s]));
  const segments = [];
  const ignored = [];
  for (const s of file.segments) {
    const m = known.get(s.id);
    if (m && m.size === s.size) segments.push({ id: s.id, size: s.size, data: toHex(s.bytes), ranges: s.ranges });
    else ignored.push(s.id);
  }
  const usage = new Map(propertyUsage(model).map((u) => [u.key, u]));
  const keyOf = propertyKeyMapper(model);
  const properties = [];
  for (const q of file.properties ?? []) {
    const key = keyOf(q.key);
    const u = usage.get(key);
    if (u && u.bytes === q.size) properties.push({ key, pid: q.pid, data: q.data });
    else ignored.push(propertySegId(q.key));
  }
  const mask = modelMask(model);
  return { image: { version: IMAGE_VERSION, style: readStyle(mask) ?? 'mapped', ...(mask !== null && { mask }), appId: file.app.id, segments, properties, tables: null }, ignored };
}

export function importOkxmem(model, file, { saved = {}, defaults = initialValues(model), charset, onProgress = null, params, calc = null } = {}) {
  const { image, ignored } = imageOfOkxmem(file, model);
  return { ...reconstructValues(model, image, { saved, defaults, charset, onProgress, params, calc, overwritten: new Set() }), image, ignored };
}

const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const HEX_RE = /^(?:[0-9a-f]{2})*$/i;

export function validImage(image) {
  if (!image || typeof image !== 'object' || image.version !== IMAGE_VERSION || (image.style !== 'mapped' && image.style !== 'objects')) return false;
  if (!Array.isArray(image.segments) || image.segments.length > 64) return false;
  let total = 0;
  for (const s of image.segments) {
    if (!s || typeof s.id !== 'string' || s.id.length > 300 || !Number.isInteger(s.size) || s.size < 0 || typeof s.data !== 'string' || s.data.length !== s.size * 2 || !HEX_RE.test(s.data)) return false;
    total += s.size;
  }
  const da = image.deviceApp;
  if (da !== undefined && da !== null && (typeof da !== 'object' || !['manufacturer', 'number', 'version'].every((k) => Number.isInteger(da[k]) && da[k] >= 0 && da[k] <= 0xffff))) return false;
  const pr = image.properties;
  if (pr !== undefined && pr !== null) {
    if (!Array.isArray(pr) || pr.length > 256) return false;
    for (const p of pr) {
      if (!p || typeof p.key !== 'string' || !PROPERTY_KEY_RE.test(p.key) || typeof p.data !== 'string' || !HEX_RE.test(p.data)) return false;
      total += p.data.length / 2;
    }
  }
  const t = image.tables;
  if (t !== null && t !== undefined) {
    for (const k of ['address', 'association']) if (!t[k] || typeof t[k].hex !== 'string' || !HEX_RE.test(t[k].hex)) return false;
    total += (t.address.hex.length + t.association.hex.length) / 2;
  }
  return total <= IMAGE_MAX_BYTES;
}
