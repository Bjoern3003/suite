import { shareProject, SHARE_TIME } from './project-share.js';
import { maskShareStates, secretWarning } from './share-secrets.js';
import { restrictShareProducts, isShareProductXml, appIdOfPath, dropWarning } from './share-products.js';
import { writeKnxprojXml } from './knxproj-write.js';
import { writeZip, withFolderEntries } from './zip-write.js';
import { hash } from './zip-crypto.js';
import { schemaOf, masterInfo, chooseMaster, otherMaster, masterWarning } from './knxproj-master.js';
import { liftFailureError, liftProductPackage, mergeIdMaps, productLiftWarnings, liftNoteWarnings } from './knxproj-products-lift.js';
import { applyIdMap, ConvertError, schemaOfXml, ETS5_SCHEMA, ETS6_SCHEMA, SCHEMA_MIN, SCHEMA_MIN_PRODUCT } from '../knx-convert/src/index.js';
import { N_ } from './i18n.js';

const headOf = (f) => f.head ?? (f.data instanceof Uint8Array ? f.data : f.raw?.method === 0 ? f.raw.data : '');
const enc = (s) => new TextEncoder().encode(s);
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
export function knxprojFileName(name) {
  const base = String(name ?? '').replace(/[\\/:*?"<>|\0-\x1f]/g, '_').replace(/[. ]+$/, '').trim() || 'Projekt';
  return `${WINDOWS_RESERVED.test(base) ? '_' : ''}${base}.knxproj`;
}

export const knxprojInfoText = (guid, name, protectedProject) =>
  `{\r\n  "ProjectGuid": ${JSON.stringify(guid)},\r\n  "ProjectName": ${JSON.stringify(name)},\r\n  "IsPasswordProtected": ${protectedProject ? 'true' : 'false'}\r\n}`;

export const PROJECT_ID_SEED = 'openknx-project:';

export function idsFromSeed(seed) {
  const h = hex(hash('sha256', enc(String(seed))));
  const guid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
  return { projectId: `P-${h.slice(0, 4).toUpperCase()}`, guid };
}

export const shareSeed = (projectId, name, now) => `openknx-share:${projectId ?? ''}:${name ?? ''}:${now}`;

export function writeShareKnxproj({ project, deviceIds = [], name, deflateRaw = null, values = () => ({}), model = () => null, productRefs = () => null, productFiles = [], codec, now = new Date().toISOString(), seed, anonymize, t } = {}) {
  const target = Number.isInteger(project?.etsSchema) && project.etsSchema >= SCHEMA_MIN ? project.etsSchema : ETS6_SCHEMA;
  const isEts5 = target <= ETS5_SCHEMA;
  const ets6Schema = target;
  const shared = shareProject(project, deviceIds, { name, anonymize });
  if (!shared.devices.length) return null;
  const p = shared.project;
  const masked = maskShareStates(p.devices, new Map(p.devices.map((d) => [d.id, values(d.id) ?? {}])), model);
  const states = masked.states;
  const ids = idsFromSeed(seed ?? shareSeed(project?.id, p.name, now));
  const xml = writeKnxprojXml({ project: p, states, model, productRefs, ids, now: SHARE_TIME, tool: { createdBy: 'OpenKNX Editor' }, schema: target, ets6Schema, t });

  const outer = [];
  const shareApps = new Set(productFiles.map((f) => appIdOfPath(f.name)).filter(Boolean));
  const textOf = (f) => {
    const bytes = f.data instanceof Uint8Array ? f.data : f.raw?.method === 0 ? f.raw.data : null;
    return f.text ? f.text() : bytes ? new TextDecoder('utf-8').decode(bytes) : null;
  };
  const shareTexts = new Map();
  for (const f of productFiles) if (isShareProductXml(f.name)) { const text = textOf(f); if (text !== null) shareTexts.set(f.name, text); }
  const restricted = restrictShareProducts(shareTexts, (id) => shareApps.has(id));
  const files = productFiles.map((f) => (restricted.texts.has(f.name) ? { name: f.name, data: enc(restricted.texts.get(f.name)) } : f)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const schema = schemaOf(xml.files.find((f) => f.name === 'project.xml')?.text ?? '');
  const warnings = [...xml.report.warnings];
  if (masked.count) warnings.push(secretWarning(masked.count));
  if (restricted.refs) warnings.push(dropWarning(restricted.refs));
  const masters = files.filter((f) => f.name === 'knx_master.xml');
  const candidates = masters.map((f) => ({ f, info: masterInfo(headOf(f)) }));
  const master = chooseMaster(candidates, schema)?.f ?? null;
  const mixed = master || !schema ? null : otherMaster(candidates, schema);
  if (master) outer.push(master);
  else if (mixed) { outer.push(mixed.f); }
  else warnings.push(masterWarning(masters.length ? 'masterSchema' : 'masterMissing', masters.length ? { schema: schema ?? '?' } : null));
  let rewritten = 0;
  let liftFrom = null;
  let kept = 0;
  let unknown = 0;
  const notes = [];
  const appIdMap = {};
  const textOfFile = (f) => {
    const bytes = f.data instanceof Uint8Array ? f.data : f.raw?.method === 0 ? f.raw.data : null;
    return f.text ? f.text() : bytes ? new TextDecoder('utf-8').decode(bytes) : null;
  };
  const liftedFiles = new Map();
  const groups = new Map();
  for (const f of files) {
    if (f.name === 'knx_master.xml' || /\.signature$/i.test(f.name)) continue;
    const manu = /^(M-[0-9A-Fa-f]+)[\\/]/.exec(f.name)?.[1];
    if (manu) (groups.get(manu) ?? groups.set(manu, []).get(manu)).push(f);
  }
  for (const list of groups.values()) {
    const texts = {};
    const byName = new Map();
    let behind = false;
    for (const f of list) {
      if (!/\.xml$/i.test(f.name)) continue;
      const text = textOfFile(f);
      const v = text === null ? null : schemaOfXml(text);
      if (v === null || v > target) continue;
      if (v < SCHEMA_MIN_PRODUCT) { kept += 1; continue; }
      texts[f.name] = text;
      byName.set(f.name, f);
      if (v < target) behind = true;
    }
    if (!behind) continue;
    const baggages = {};
    for (const f of list) if (/(^|[\\/])Baggages[\\/]/i.test(f.name) && typeof f.bytes === 'function') baggages[f.name] = f.bytes();
    let r;
    try { r = liftProductPackage({ files: texts, baggages: Object.keys(baggages).length ? baggages : null, to: ets6Schema, deflateRaw }); } catch (e) {
      if (e instanceof ConvertError && e.code === 'targetUnsupported' && target > ETS6_SCHEMA) { unknown += byName.size; continue; }
      if (e instanceof ConvertError) throw liftFailureError(e, target);
      throw e;
    }
    notes.push(...r.notes);
    mergeIdMaps(appIdMap, r.appIdMap);
    for (const n of r.removed) liftedFiles.set(n, null);
    const olds = new Map((r.moves ?? []).map((m) => [m.to, m.from]));
    for (const n of r.changed) {
      const old = olds.get(n);
      if (old && old !== n) liftedFiles.set(old, null);
      liftedFiles.set(n, { name: n, data: enc(r.files[n]) });
      rewritten += 1;
    }
    liftFrom = r.from === null ? liftFrom : liftFrom === null ? r.from : Math.min(liftFrom, r.from);
  }
  const have = new Set(files.map((f) => f.name));
  for (const f of files) {
    if (f.name === 'knx_master.xml' || /\.signature$/i.test(f.name)) continue;
    const l = liftedFiles.get(f.name);
    if (l === null) continue;
    outer.push(l ?? f);
  }
  for (const [n, v] of liftedFiles) if (v && !have.has(n)) outer.push(v);
  warnings.push(...productLiftWarnings(rewritten, { ets6Schema, from: liftFrom ?? undefined }), ...liftNoteWarnings(notes, { ets6Schema }));
  if (unknown) warnings.push({ code: 'productSchemaUnknownTarget', text: N_('{count} Herstellerdateien der Produktdaten haben ein älteres Schema als das Projekt (Schema {to}); der Editor kennt Schema {to} noch nicht und kann sie nicht umschreiben – sie bleiben unverändert im Originalschema (ungeprüft).'), params: { count: unknown, to: target } });
  if (kept) warnings.push({ code: 'productSchemaOld', text: N_('{count} Herstellerdateien der Produktdaten haben ein Schema älter als {min} (ETS4) und bleiben unverändert im Originalschema (ungeprüft).'), params: { count: kept, min: SCHEMA_MIN_PRODUCT } });
  if (!isEts5) outer.push({ name: `${xml.projectId}.info`, data: enc(knxprojInfoText(ids.guid, p.name, false)) });
  const mapIds = Object.keys(appIdMap).length ? (text) => applyIdMap(text, appIdMap) : (text) => text;
  for (const f of xml.files) outer.push({ name: `${xml.projectId}/${f.name}`, data: enc(mapIds(f.text)) });
  return {
    bytes: writeZip(isEts5 ? outer : withFolderEntries(outer), { codec }), fileName: knxprojFileName(p.name), projectId: xml.projectId,
    report: { counts: shared.counts, warnings },
  };
}
