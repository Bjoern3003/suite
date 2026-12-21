import { Inflate } from 'fflate';
import { openKnxproj, projectXmlTexts, KnxprojFileError } from '../../shared/core/knxproj-container.js';
import { N_ } from '../../shared/core/i18n.js';
import { readKnxprojXml } from '../../shared/core/knxproj-read.js';
import { readProductData, forApps } from '../../shared/core/knxproj-products.js';
import { checkProductData, hasProjectSignature } from '../../shared/core/product-check.js';
import { UNSUPPORTED_MEDIUM, unsupportedMedia, unsupportedMediaList } from '../../shared/core/topology-media.js';
import { mapKnxprojStructure } from '../../shared/core/knxproj-import.js';
import { importDeviceValues, importDeviceLinks } from '../../shared/core/knxproj-values.js';
import { readKnxprod, localize, appLang } from '../../shared/core/knxprod.js';
import { createInstanceCache } from '../../shared/core/instances.js';
import { deviceModelOf } from '../../shared/core/knxproj-device-model.js';
import { readMeta, META_VERSION, appNameTr, hardwareProducts } from '../../shared/core/meta.js';
import { VALUES_SCHEMA } from '../../shared/core/logic.js';
import { MAX_TEXT_LENGTH } from '../../shared/core/calc/script-write.js';
import { effectiveCharset } from '../../shared/core/charset.js';
import { readDpts, mergeDpts } from '../../shared/core/dpt.js';
import { modelChannels } from '../../shared/core/function-channels.js';
import { associationRows, associations as gaAssociations, gaLengths as gaLengthsOf, gaOf, COM_KEY_RE } from '../../shared/core/group-addresses.js';
import { canonical } from '../../shared/core/device-history.js';
import { applyKeys, channelRefsOf, sameChannelRefs, restoreChannelRefs, valueNormalizer, refOfApp } from '../../shared/core/device-undo-restore.js';
import { checkComPatch, applyComPatch } from '../../shared/core/com-settings.js';
import { resolveModelKey } from '../../shared/core/id-zeros.js';
import { removeChannelRefs } from '../../shared/core/functions.js';
import { fullValues, visibleComs, planApplicationChange, linkedBlock, countLinks, unlinkComs, relinkComs, compatibility, changeWays, droppedLinks } from '../../shared/core/upgrade.js';
import { changePaths } from '../../shared/core/upgrade-paths.js';
import { linkedComIds } from '../../shared/core/group-addresses.js';
import { isCharset } from '../../shared/core/charset.js';
import { etsSchemaOf } from '../../shared/core/knxproj-master.js';
import { ETS6_SCHEMA } from '../../shared/core/schema-caps.js';
import { hash } from '../../shared/core/zip-crypto.js';
import { boundedComment } from '../../shared/core/rtf.js';
import { imageType } from '../../shared/core/image-type.js';
import { projectEtsApps, etsAppPublic } from '../../shared/core/etsapp.js';
import { writeShareKnxproj } from '../../shared/core/knxproj-share-write.js';
import { carriedApps } from '../../shared/core/share-products.js';
import { chooseProductRef } from '../../shared/core/knxproj-write.js';
import { deviceAddressText } from '../../shared/core/device-label.js';
import { checkTodoText, checkTodoState, checkTodoPath, checkTodoAfter, checkTodoRestore, insertTodos, moveAccomplishedTodo } from '../../shared/core/todo-edit.js';
import { attachmentPath, projectAttachments } from '../../shared/core/project-attachments.js';
import AdmZip from './adm-zip.js';

const APP_CACHE = 2;
const HEAD_BYTES = 1 << 18;
const NAME_MAX = 200;
const YIELD_MS = 40;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

export const TICKET_MS = 15 * 60 * 1000;
export const TICKET_MAX = 16;

export class SessionError extends Error {
  constructor(status, text, params = null, extra = null) { super(text); this.status = status; this.text = text; this.params = params; this.extra = extra; }
}

const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const pidOf = (appId) => hex(hash('sha1', appId)).slice(0, 16);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const codePoint = (code, all) => (Number.isInteger(code) && code >= 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : all);
const unescape = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, e) => (e[0] === '#'
  ? codePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10), all) : ENTITIES[e.toLowerCase()]));

function headOf(raw) {
  if (raw.method === 0) return raw.data.subarray(0, HEAD_BYTES);
  const parts = [];
  let size = 0;
  const inf = new Inflate((chunk) => { parts.push(chunk); size += chunk.length; });
  for (let o = 0; o < raw.data.length && size < HEAD_BYTES; o += 1 << 15) inf.push(raw.data.subarray(o, o + (1 << 15)), o + (1 << 15) >= raw.data.length);
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function appHeader(container, app) {
  const text = new TextDecoder('utf-8').decode(headOf(container.raw(app.file)));
  const tag = /<ApplicationProgram\s[^>]*>/.exec(text)?.[0] ?? '';
  const attr = (n) => { const m = new RegExp(`\\s${n}="([^"]*)"`).exec(tag); return m ? unescape(m[1]) : undefined; };
  return {
    id: attr('Id') ?? app.id, name: attr('Name') ?? app.id, number: attr('ApplicationNumber'), version: attr('ApplicationVersion'),
    mask: attr('MaskVersion'), secure: attr('IsSecureEnabled') === 'true', languages: [], defaultLanguage: attr('DefaultLanguage'),
    replaces: (attr('ReplacesVersions') ?? '').trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0),
  };
}

function metaOf(container, manufacturer, masterText) {
  const files = [container.master, `${manufacturer}/Hardware.xml`, `${manufacturer}/Catalog.xml`].filter((f) => f && container.has(f));
  return readMeta({
    getEntries: () => files.map((entryName) => ({ entryName })),
    readAsText: (e) => (e.entryName === container.master ? masterText() : container.text(e.entryName)),
  }, undefined, { hardwareItems: true });
}

export async function openProjectSession(bytes, { password, fileName = 'projekt.knxproj', codec, fail, newId, t = (s) => s, progress = () => {}, signal } = {}) {
  const check = () => { if (signal?.aborted) throw new KnxprojFileError('cancelled', N_('Öffnen abgebrochen.')); };
  let last = Date.now();
  const pause = async () => { await tick(); last = Date.now(); check(); };
  const soon = () => (Date.now() - last >= YIELD_MS ? pause() : null);
  progress({ step: 'decrypt' });
  await pause();
  const container = openKnxproj(bytes, { password, codec, verify: true, skipAttachments: true, ...(fail && { fail }) });
  const etsProject = container.projects[0];
  progress({ step: 'decrypt', info: { encrypted: !!etsProject?.encrypted } });
  progress({ step: 'read' });
  await pause();
  const model = readKnxprojXml(projectXmlTexts(etsProject));
  { const bad = unsupportedMedia(model.installations); if (bad.length) throw new KnxprojFileError('mediumUnsupported', UNSUPPORTED_MEDIUM, { lines: unsupportedMediaList(bad) }); }
  const pd = readProductData(container);
  progress({ step: 'products', done: 0, total: pd.apps.size });
  await pause();
  let master = null;
  const masterText = () => (master ??= container.master ? container.text(container.master) : '');

  const opened = new Date().toISOString();
  const built = new Map();
  const metas = new Map();
  const entries = [];
  for (const appId of [...pd.apps.keys()].sort()) {
    const app = pd.apps.get(appId);
    const head = appHeader(container, app);
    if (!metas.has(app.manufacturer)) metas.set(app.manufacturer, metaOf(container, app.manufacturer, masterText));
    const meta = metas.get(app.manufacturer);
    const pid = pidOf(appId);
    built.set(appId, { pid });
    const bare = meta.hardwareItems.filter((x) => x.appId === appId);
    entries.push({
      id: pid, file: fileName, added: opened, source: { kind: 'knxproj', file: fileName },
      ...forApps({ metaVersion: META_VERSION, manufacturer: meta.manufacturer, manufacturerId: meta.manufacturerId, items: meta.items, i18n: meta.i18n, apps: [head] }),
      ...(bare.length && { hardwareItems: bare }),
    });
    progress({ step: 'products', done: entries.length });
    await soon();
  }
  const byPid = new Map(entries.map((e) => [e.id, e]));

  progress({ step: 'structure' });
  await pause();
  const s = mapKnxprojStructure(model, { newId, deviceApp: (D) => pd.deviceApp(D, built) });
  const ets = new Map();
  for (const x of s.devices) {
    ets.set(x.device.id, x.ets);
    if (!x.device.appId) continue;
    const l = importDeviceLinks(null, x.device.appId, x.ets, s.gaIds, { keyFallback: true });
    if (Object.keys(l.links).length) x.device.links = l.links;
  }
  progress({ step: 'structure', info: { areas: s.counts.areas ?? 0, lines: s.counts.lines ?? 0, spaces: s.counts.spaces ?? 0, groupAddresses: s.counts.groupAddresses ?? 0 } });
  check();
  const name = (s.name || etsProject.info?.ProjectName || fileName.replace(/\.knxproj$/i, '') || 'Projekt').trim().slice(0, NAME_MAX) || 'Projekt';
  const project = {
    id: newId(), name, description: boundedComment(s.description), ...(s.charset && { charset: s.charset }), created: opened, modified: opened,
    etsSchema: etsSchemaOf(model.schema?.version) ?? ETS6_SCHEMA,
    ...['projectStart', 'ipMulticast', 'backboneSecurity', 'routingLatency', 'syncLatencyFraction', 'backboneBusAccess', 'projectNumber', 'contractNumber', 'projectType', 'status'].reduce((o, k) => (s[k] !== undefined ? { ...o, [k]: s[k] } : o), {}),
    ...(model.installations[0]?.attrs?.IPRoutingBackboneKey && { backboneKeyed: true }),
    todos: s.todos, tags: s.tags, ...(s.namespace && { namespace: s.namespace }), topology: s.topology, buildings: s.buildings, trades: s.trades, groupAddresses: s.groupAddresses, devices: s.devices.map((x) => x.device),
    imported: { kind: 'knxproj', file: fileName, at: opened, projectId: model.projectId ?? etsProject.id, details: true, functions: true },
  };
  const productCheck = checkProductData({ names: container.names, text: container.text }, { signatureInfo: hasProjectSignature(container) });
  const warnings = [...model.report.filter((r) => r.code !== 'spaceType' && r.code !== 'unknownElement'), ...s.report.warnings, ...productCheck.warnings];
  const notMapped = [...model.report.filter((r) => r.code === 'unknownElement'), ...s.report.notMapped];
  const report = {
    counts: { ...s.counts, applications: entries.length, devicesWithoutApplication: s.devices.filter((x) => !x.device.appId).length },
    warnings, notMapped, infos: s.report.infos, productData: productCheck.info,
  };

  const apps = new Map();
  const adopted = new Map();
  function app(pid, appId) {
    if (adopted.has(pid)) return adopted.get(pid).hits.get(appId) ?? null;
    const e = byPid.get(pid);
    if (!e || !e.apps.some((a) => a.id === appId)) return null;
    if (apps.has(appId)) { const hit = apps.get(appId); apps.delete(appId); apps.set(appId, hit); return hit; }
    const b = pd.build(appId);
    const parsed = readKnxprod(b.buffer, { appId }).find((a) => a.id === appId);
    if (!parsed) return null;
    const hit = { app: parsed, zip: new AdmZip(b.buffer), buffer: b.buffer };
    apps.set(appId, hit);
    while (apps.size > APP_CACHE) apps.delete(apps.keys().next().value);
    const head = e.apps.find((a) => a.id === appId);
    if (head && !head.languages.length) head.languages = [...(parsed.languages ?? [])];
    if (head && !head.tr) head.tr = appNameTr(parsed);
    return hit;
  }

  const instances = createInstanceCache({ max: 16 });
  const tpls = new WeakMap();
  const templateOf = (hit, lang) => {
    if (!hit) return null;
    const l = appLang(hit.app, lang);
    let byLang = tpls.get(hit);
    if (!byLang) tpls.set(hit, byLang = new Map());
    if (!byLang.has(l)) byLang.set(l, localize(hit.app, l));
    return byLang.get(l);
  };
  const instanceModel = (tpl, values) => instances.get(tpl, values ?? {});

  const states = new Map();
  function state(dev) {
    if (states.has(dev)) return states.get(dev);
    const device = project.devices.find((x) => x.id === dev);
    if (!device) return null;
    let st = {};
    const hit = device.appId ? app(device.pid, device.appId) : null;
    if (hit) {
      const m = deviceModelOf(templateOf(hit, null), ets.get(dev), instances);
      const { charset } = effectiveCharset(m, { project: { charset: s.charset } });
      const v = importDeviceValues(m, ets.get(dev), { charset });
      const l = importDeviceLinks(m, device.appId, ets.get(dev), s.gaIds);
      if (Object.keys(l.links).length) device.links = l.links; else delete device.links;
      st = { valuesSchema: VALUES_SCHEMA, values: v.values };
    }
    states.set(dev, st);
    return st;
  }
  function putState(dev, body) {
    const st = state(dev);
    if (!st) return null;
    const { unlink, ...b } = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const values = b.values && typeof b.values === 'object' && !Array.isArray(b.values) ? b.values : st.values;
    const next = { ...b, valuesSchema: VALUES_SCHEMA, values, savedAt: new Date().toISOString() };
    const d = project.devices.find((x) => x.id === dev);
    if (d?.loaded?.parameters && canonical(st.values ?? {}) !== canonical(values ?? {})) { d.loaded = { ...d.loaded }; delete d.loaded.parameters; }
    let removed = [];
    if (Array.isArray(unlink)) {
      removed = [...new Set(unlink)].filter((k) => typeof k === 'string' && d?.links?.[k]?.length);
      if (removed.length) {
        unlinkComs(d, removed);
        if (d.loaded && typeof d.loaded === 'object') { d.loaded = { ...d.loaded }; delete d.loaded.groups; }
      }
    }
    states.set(dev, next);
    return { ...next, loaded: { ...(d?.loaded ?? {}) }, ...(Array.isArray(unlink) ? { links: d?.links ?? {}, removed } : {}) };
  }

  const deviceOf = (dev) => {
    const d = project.devices.find((x) => x.id === dev);
    if (!d) throw new SessionError(404, N_('Gerät nicht gefunden.'));
    return d;
  };

  function changeSetup(dev, { pid, appId, charset } = {}, { external = null, known = [], lang } = {}) {
    const d = deviceOf(dev);
    if (d.pid === pid && d.appId === appId) throw new SessionError(400, N_('Das Gerät verwendet diese Applikation bereits.'));
    if (!external && !byPid.has(pid) && !adopted.has(pid)) throw new SessionError(404, N_('Produkt oder Applikation nicht im Projekt.'));
    const target = external ?? app(pid, appId);
    if (!target) throw new SessionError(404, N_('Applikation nicht im Produkt.'));
    const saved = d.appId ? state(dev) ?? {} : {};
    const newTemplate = templateOf(target, lang || saved.lang);
    const oldTemplate = d.appId ? templateOf(app(d.pid, d.appId), lang || saved.lang) : null;
    const setting = isCharset(charset) ? charset : undefined;
    const cs = effectiveCharset(newTemplate, { project: { charset: s.charset }, setting }).charset;
    const fileVersions = entries.flatMap((e) => e.apps.map((a) => ({ id: a.id, number: a.number, version: a.version, replaces: a.replaces ?? [] })));
    const all = [...fileVersions, ...known];
    const compat = compatibility(oldTemplate ?? { id: d.appId }, newTemplate, all);
    return { d, pid, appId, saved, oldTemplate, newTemplate, cs, setting, known: all, compat, lang: lang || saved.lang || '' };
  }

  function planWith(x, { migrate = true, t, calc = null, progress = null, unlinkAll = false } = {}) {
    const { d } = x;
    return { d, ...planApplicationChange({ oldTemplate: x.oldTemplate, newTemplate: x.newTemplate, inst: instanceModel, oldAppId: d.appId, saved: x.saved, linked: linkedComIds(d), links: d.links ?? null,
      comSettings: d.coms ?? {}, charset: x.cs, ...(t ? { t } : {}), migrate: migrate !== false, unlinkAll, known: x.known, calc, progress }) };
  }

  const tickets = new Map();
  const staleError = () => new SessionError(409, N_('Das Ergebnis der Vorabprüfung gilt nicht mehr – Gerät oder Projekt wurden inzwischen geändert. Bitte erneut prüfen.'), null, { code: 'changeStale' });
  const impossibleError = () => new SessionError(400, N_('Für diese Version gibt es keinen vorgesehenen Migrationsweg – nur die Standardeinstellung ist möglich.'), null, { code: 'migrateImpossible' });
  const stampOf = ({ d, saved, to, setting, lang, known }) => canonical({
    from: [d.pid ?? null, d.appId ?? null], to: [to.pid, to.appId], values: saved?.values ?? {}, links: d.links ?? {}, linked: [...linkedComIds(d)].map(String).sort(),
    coms: d.coms ?? null, charset: [s.charset ?? null, setting ?? null], lang: lang ?? '', known: [...new Set((known ?? []).map((k) => `${k.id}|${k.version}|${(k.replaces ?? []).join(',')}`))].sort(),
  });
  function putTicket(entry, at) {
    for (const [id, x] of tickets) if (x.expires <= at) tickets.delete(id);
    while (tickets.size >= TICKET_MAX) tickets.delete(tickets.keys().next().value);
    let id;
    do id = `${newId()}${newId()}`; while (tickets.has(id));
    const expires = at + TICKET_MS;
    tickets.set(id, { ...entry, expires });
    return { ticket: id, expiresAt: new Date(expires).toISOString() };
  }
  const withLinks = (coms, d, oldModel) => coms.map((c) => ({ ...c, links: droppedLinks([{ ...c, linked: true }], d.links ?? null, { oldAppId: d.appId, oldModel })[0]?.gas.length ?? 0 }));
  const planOnly = ({ next, mapped, dropped, warnings, coms, comSettings, nextComs, compat, migrate, unlink, unlinkAll, relink }) => structuredClone({ next, mapped, dropped, warnings, coms, comSettings, nextComs, compat, migrate, unlink, unlinkAll, relink });

  function checkApplication(dev, body = {}, { external = null, t, known = [], lang, calc = null, more = () => false, progress = () => {}, now = Date.now } = {}) {
    progress({ step: 'compat' });
    const x = changeSetup(dev, { pid: body.pid, appId: body.appId, charset: body.charset }, { external, known, lang });
    const ways = changeWays(x.compat);
    progress({ step: 'compat', done: 1, total: 1, info: { compat: x.compat } });
    let migrate = null;
    if (ways.migrate !== 'impossible') {
      migrate = planWith(x, { migrate: true, t, calc, progress: ({ done, total }) => progress({ step: 'plan', done, total }) });
      if (more(migrate)) return { more: true, plan: migrate };
    }
    progress({ step: 'reset' });
    const reset = planWith(x, { migrate: false, t, unlinkAll: true });
    let migrateOut = null;
    if (migrate) {
      const oldModel = migrate.oldModel;
      const items = migrate.dropped.length + migrate.warnings.length + migrate.coms.length;
      progress({ step: 'paths', done: 0, total: items });
      const oldFull = oldModel ? fullValues(oldModel, x.saved.values ?? {}) : {};
      const a = changePaths(oldModel, oldFull, { dropped: migrate.dropped, coms: migrate.coms, progress: ({ done }) => progress({ step: 'paths', done, total: items }) });
      const w = changePaths(oldModel, oldFull, { dropped: migrate.warnings, progress: ({ done }) => progress({ step: 'paths', done: a.dropped.length + a.coms.length + done, total: items }) });
      migrateOut = { mapped: migrate.mapped.length, dropped: a.dropped, warnings: w.dropped, coms: withLinks(a.coms, x.d, oldModel), comSettings: migrate.comSettings, unlink: migrate.unlink };
    }
    const resetOut = { coms: withLinks(reset.coms, x.d, reset.oldModel), comSettings: reset.comSettings, unlink: reset.unlink, links: countLinks(x.d.links) };
    const from = { pid: x.d.pid ?? null, appId: x.d.appId ?? null, number: x.oldTemplate?.number ?? null, version: x.oldTemplate?.version ?? null };
    const to = { pid: x.pid, appId: x.appId, number: x.newTemplate?.number ?? null, version: x.newTemplate?.version ?? null };
    const { ticket, expiresAt } = putTicket({
      dev, stamp: stampOf({ ...x, to }), from, to, lang: x.lang, setting: x.setting, global: !!external,
      plans: { migrate: migrate ? planOnly(migrate) : null, reset: planOnly(reset) },
    }, now());
    return { ticket, expiresAt, compat: x.compat, ways, from, to, variants: { migrate: migrateOut, reset: resetOut } };
  }

  function ticketInfo(ticket, dev) {
    const tk = typeof ticket === 'string' ? tickets.get(ticket) : null;
    return tk && tk.dev === dev ? { global: tk.global, to: { ...tk.to } } : null;
  }

  function changeWithTicket(dev, { ticket, variant } = {}, { external = null, known = [], lang, now = Date.now } = {}) {
    if (variant !== 'migrate' && variant !== 'reset') throw new SessionError(400, N_('Unbekannte Variante des Wechsels.'));
    const tk = typeof ticket === 'string' ? tickets.get(ticket) : null;
    const own = !!tk && tk.dev === dev;
    const at = now();
    if (own && tk.expires > at && variant === 'migrate' && !tk.plans.migrate) throw impossibleError();
    if (own) tickets.delete(ticket);
    if (!own || tk.expires <= at) throw staleError();
    if (lang && tk.lang && lang !== tk.lang) throw staleError();
    const d = deviceOf(dev);
    const { pid, appId } = tk.to;
    if (tk.global ? !external : (!byPid.has(pid) && !adopted.has(pid)) || !app(pid, appId)) throw staleError();
    const saved = d.appId ? state(dev) ?? {} : {};
    const fileVersions = entries.flatMap((e) => e.apps.map((a) => ({ id: a.id, number: a.number, version: a.version, replaces: a.replaces ?? [] })));
    if (stampOf({ d, saved, to: tk.to, setting: tk.setting, lang: tk.lang, known: [...fileVersions, ...known] }) !== tk.stamp) throw staleError();
    const plan = structuredClone(tk.plans[variant]);
    const stamp = stampAfter(saved);
    return changeApplication(dev, { pid, appId, unlinkDropped: true }, { external, planned: { ...plan, next: { ...plan.next, savedAt: stamp, changedAt: stamp }, d } });
  }

  function changeApplication(dev, body, { external = null, planned } = {}) {
    const plan = planned;
    const { d, next, nextComs } = plan;
    const block = linkedBlock(plan.coms, d.appId);
    if (block && body?.unlinkDropped !== true) throw new SessionError(409, block.text, block.params);
    const unlinked = block || plan.unlinkAll ? plan.unlink : [];
    if (external && !adopted.has(body.pid)) {
      const entry = { ...structuredClone(external.entry), source: { kind: 'catalog', file: external.entry.file } };
      adopted.set(body.pid, { entry, hits: new Map([[body.appId, { app: external.app, zip: external.zip, buffer: external.buffer }]]) });
      entries.push(entry);
    } else if (external) adopted.get(body.pid).hits.set(body.appId, { app: external.app, zip: external.zip, buffer: external.buffer });
    if (body.appId !== d.appId) removeChannelRefs(project.buildings, dev);
    Object.assign(d, { pid: body.pid, appId: body.appId, modified: new Date().toISOString() });
    if (d.product) {
      const hw = (() => { try { return hardwareProducts((external ?? app(body.pid, body.appId))?.zip, body.appId); } catch { return []; } })();
      const hps = [...new Set(hw.map((x) => x.hardware2ProgramRefId))].map((hp) => ({ appId: body.appId, hp, products: hw.filter((x) => x.hardware2ProgramRefId === hp).map((x) => ({ id: x.productRefId, orderNumber: x.orderNumber })) }));
      const ref = chooseProductRef(hps, { appId: body.appId, product: d.product });
      if (ref) d.product = { ...d.product, productRefId: ref.productRefId, hardware2ProgramRefId: ref.hardware2ProgramRefId };
    }
    if (d.loaded && typeof d.loaded === 'object') { d.loaded = { ...d.loaded }; for (const k of ['application', 'parameters', 'groups']) delete d.loaded[k]; }
    if (Object.keys(nextComs).length || d.coms !== undefined) d.coms = nextComs; else delete d.coms;
    if (unlinked.length) unlinkComs(d, unlinked.map((x) => x.com));
    relinkComs(d, plan.relink);
    states.set(dev, next);
    return { ...plan, unlinked };
  }

  const UNDO_PARTS = ['links', 'coms', 'values', 'app'];
  const UNDO_APP_KEYS = ['id', 'state', 'functionChannels'];
  const UNDO_REF_RE = /^[\w.:-]{1,300}$/;
  const UNDO_MAX_KEYS = 5000;
  const ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
  const UNDO_FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const isId = (id) => typeof id === 'string' && ID_RE.test(id) && !UNDO_FORBIDDEN.has(id);
  const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const linksOf = (l) => (Array.isArray(l) && l.length ? [...l] : undefined);
  const stamps = ({ savedAt: _s, changedAt: _c, ...rest }) => rest;
  const stampAfter = (old) => {
    const prev = Math.max(Date.parse(old?.savedAt) || 0, Date.parse(old?.changedAt) || 0);
    return new Date(Math.max(Date.now(), prev + 1)).toISOString();
  };
  const undoBad = () => new SessionError(400, N_('Ungültiges Abbild.'));

  function undoAppRead(d, key) {
    if (key === 'id') return { pid: d.pid, ...(d.appId ? { appId: d.appId } : {}) };
    if (key === 'state') return state(d.id);
    return channelRefsOf(project.buildings, d.id);
  }
  function undoRead(d, part, key) {
    if (part === 'links') return linksOf(d.links?.[key]);
    if (part === 'coms') return clone(d.coms?.[key]);
    return clone(hasOwn(state(d.id)?.values, key) ? state(d.id).values[key] : undefined);
  }
  function undoImage(dev, parts) {
    const d = deviceOf(dev);
    state(dev);
    if (!parts.length || !parts.every((x) => UNDO_PARTS.includes(x))) throw new SessionError(400, N_('Ungültige Teile des Abbilds.'));
    const image = {};
    for (const part of new Set(parts)) {
      const out = Object.create(null);
      if (part === 'links') { for (const [k, l] of Object.entries(d.links ?? {})) { const v = linksOf(l); if (v) out[k] = v; } }
      else if (part === 'coms') Object.assign(out, clone(d.coms ?? {}));
      else if (part === 'values') { for (const [k, v] of Object.entries(state(dev)?.values ?? {})) if (refOfApp(d.appId, k)) out[k] = clone(v); }
      else {
        const st = state(dev);
        out.id = undoAppRead(d, 'id');
        out.state = st && Object.keys(st).length ? clone(stamps(st)) : null;
        out.functionChannels = undoAppRead(d, 'functionChannels');
      }
      image[part] = out;
    }
    return image;
  }
  function undoState(dev, parts) {
    const list = [...new Set(parts)];
    const image = undoImage(dev, list);
    const out = { changedAt: project.modified ?? '', image };
    if (list.includes('values') || list.includes('app')) out.valuesChangedAt = state(dev)?.changedAt ?? '';
    return out;
  }
  function restoreUndo(dev, body) {
    const d = deviceOf(dev);
    state(dev);
    const { expect, target } = body ?? {};
    if (!isMap(expect) || !isMap(target)) throw undoBad();
    const parts = [...new Set([...Object.keys(expect), ...Object.keys(target)])];
    if (!parts.length || !parts.every((x) => UNDO_PARTS.includes(x) && (expect[x] === undefined || isMap(expect[x])) && (target[x] === undefined || isMap(target[x])))) throw undoBad();
    const keys = Object.fromEntries(parts.map((part) => [part, [...new Set([...Object.keys(expect[part] ?? {}), ...Object.keys(target[part] ?? {})])]]));
    if (parts.some((part) => keys[part].length > UNDO_MAX_KEYS) || keys.app?.some((k) => !UNDO_APP_KEYS.includes(k)) || (keys.values && keys.app)) throw undoBad();
    if (keys.app?.includes('id') && !keys.app.includes('state')) throw undoBad();
    const want = (part, k) => (hasOwn(target[part], k) ? target[part][k] : undefined);
    const was = (part, k) => (hasOwn(expect[part], k) ? expect[part][k] : undefined);

    for (const k of keys.links ?? []) {
      if (typeof k !== 'string' || !COM_KEY_RE.test(k)) throw new SessionError(400, N_('Ungültiges Kommunikationsobjekt.'));
      const l = want('links', k);
      if (l !== undefined && (!Array.isArray(l) || l.length > 500 || !l.every(isId) || new Set(l).size !== l.length)) throw new SessionError(400, N_('Ungültige Liste der Kommunikationsobjekte bzw. Gruppenadressen.'));
      if (l?.some((id) => !gaOf(project.groupAddresses, id))) throw new SessionError(409, N_('Eine Gruppenadresse dieses Schritts gibt es nicht mehr – Rückgängig ist nicht möglich.'), null, { code: 'undoStale', keys: { links: [k] } });
    }
    const nextOwn = {};
    for (const k of keys.coms ?? []) {
      if (typeof k !== 'string' || !COM_KEY_RE.test(k)) throw new SessionError(400, N_('Ungültiges Kommunikationsobjekt.'));
      const sv = want('coms', k);
      if (sv === undefined) continue;
      if (!isMap(sv)) throw new SessionError(400, N_('Ungültige Einstellungen des Kommunikationsobjekts.'));
      const { patch, error, params } = checkComPatch(sv, {});
      if (error) throw new SessionError(400, error, params ?? null);
      nextOwn[k] = applyComPatch(null, patch);
    }
    for (const k of keys.values ?? []) {
      if (typeof k !== 'string' || !UNDO_REF_RE.test(k) || UNDO_FORBIDDEN.has(k)) throw undoBad();
      const v = want('values', k);
      if (v !== undefined && (v === null || !['string', 'number', 'boolean', 'object'].includes(typeof v) || (typeof v === 'string' && v.length > MAX_TEXT_LENGTH))) throw undoBad();
    }
    const wantApp = keys.app?.includes('id') ? want('app', 'id') : undefined;
    if (keys.app?.includes('id') && (!isMap(wantApp) || typeof wantApp.pid !== 'string' || (wantApp.appId !== undefined && typeof wantApp.appId !== 'string'))) throw undoBad();
    if (keys.app?.includes('state')) {
      const st = want('app', 'state');
      if (st !== null && (!isMap(st) || (st.values !== undefined && !isMap(st.values)))) throw undoBad();
    }
    if (keys.app?.includes('functionChannels')) {
      const fc = want('app', 'functionChannels');
      if (!Array.isArray(fc) || fc.length > UNDO_MAX_KEYS || !fc.every((r) => isMap(r) && isId(r.func) && r.device === dev && typeof r.channel === 'string' && Number.isInteger(r.index) && r.index >= 0)) throw undoBad();
    }
    if (wantApp?.appId && !((byPid.has(wantApp.pid) || adopted.has(wantApp.pid)) && app(wantApp.pid, wantApp.appId))) {
      throw new SessionError(409, N_('Die Applikation dieses Schritts ist im Projektkatalog nicht mehr vorhanden – Rückgängig ist nicht möglich.'), null, { code: 'undoAppMissing' });
    }
    const effPid = wantApp ? wantApp.pid : d.pid;
    const effAppId = wantApp ? wantApp.appId : d.appId;
    const targetValues = keys.app?.includes('state') ? want('app', 'state')?.values : effAppId === d.appId ? state(dev)?.values : undefined;
    const appDef = effAppId && (keys.coms?.length || keys.links?.some((k) => linksOf(want('links', k)))) ? instanceModel(templateOf(app(effPid, effAppId), state(dev)?.lang ?? null), targetValues) : null;
    const noCom = () => new SessionError(404, N_('Kommunikationsobjekt nicht gefunden.'));
    for (const k of keys.coms ?? []) if (want('coms', k) !== undefined && !appDef?.coms?.[resolveModelKey(appDef?.coms, `${effAppId}_${k}`)]) throw noCom();
    for (const k of keys.links ?? []) if (linksOf(want('links', k)) && (!effAppId || !Object.values(appDef?.coms ?? {}).some((x) => x.oid === `${effAppId}_${k}`))) throw noCom();

    const stale = {};
    let norm = null;
    const normalizer = () => {
      if (!norm) {
        let model = null;
        try { const hit = d.appId ? app(d.pid, d.appId) : null; model = hit ? instanceModel(templateOf(hit, state(d.id)?.lang ?? null), state(d.id)?.values) : null; } catch { model = null; }
        norm = valueNormalizer(model);
      }
      return norm;
    };
    for (const part of parts) {
      for (const k of keys[part]) {
        let differs;
        if (part === 'values') {
          const cur = state(d.id)?.values;
          differs = !refOfApp(d.appId, k) || canonical(normalizer().one(k, hasOwn(cur, k) ? cur[k] : undefined)) !== canonical(normalizer().one(k, was('values', k)));
        } else if (part === 'app') {
          const cur = undoAppRead(d, k);
          const exp = was('app', k);
          differs = k === 'id' ? canonical(cur) !== canonical(exp ? { pid: exp.pid, ...(exp.appId ? { appId: exp.appId } : {}) } : exp)
            : k === 'state' ? canonical(normalizer().values(cur?.values)) !== canonical(normalizer().values(exp?.values))
              : !sameChannelRefs(cur, exp);
        } else differs = canonical(undoRead(d, part, k)) !== canonical(part === 'links' ? linksOf(was(part, k)) : was(part, k));
        if (differs) (stale[part] ??= []).push(k);
      }
    }
    const staleError = (extra) => new SessionError(409, N_('Der Stand hat sich inzwischen geändert – Rückgängig ist nicht möglich.'), null, { code: 'undoStale', keys: extra });
    if (Object.keys(stale).length) throw staleError(stale);

    const old = state(dev);
    let nextState;
    let valuesChanged = false;
    if (keys.values) {
      const nextValues = applyKeys(old?.values ?? {}, target.values ?? {}, keys.values);
      if (canonical(nextValues) !== canonical(old?.values ?? {})) { nextState = { ...old, values: nextValues }; valuesChanged = true; }
    }
    if (keys.app?.includes('state')) {
      const st = want('app', 'state');
      nextState = st === null ? {} : clone(stamps(st));
      if (canonical(st?.values ?? {}) !== canonical(old?.values ?? {})) valuesChanged = true;
    }
    const appChanged = !!wantApp && canonical({ pid: d.pid, appId: d.appId }) !== canonical({ pid: wantApp.pid, appId: wantApp.appId });
    const nextLinks = { ...(d.links ?? {}) };
    for (const k of keys.links ?? []) { const l = linksOf(want('links', k)); if (l) nextLinks[k] = l; else delete nextLinks[k]; }
    const nextComs = { ...(d.coms ?? {}) };
    for (const k of keys.coms ?? []) { if (nextOwn[k]) nextComs[k] = nextOwn[k]; else delete nextComs[k]; }
    const comm = (x) => JSON.stringify([x?.priority ?? null, x?.flags ?? null]);
    const comsChanged = (keys.coms ?? []).some((k) => canonical(d.coms?.[k]) !== canonical(nextComs[k]));
    const commChanged = (keys.coms ?? []).some((k) => comm(d.coms?.[k]) !== comm(nextComs[k]));
    const channels = keys.app?.includes('functionChannels') ? want('app', 'functionChannels') : null;
    if (channels && !restoreChannelRefs(structuredClone(project.buildings), dev, channels)) throw staleError({ app: ['functionChannels'] });

    if (appChanged) { d.pid = wantApp.pid; if (wantApp.appId) d.appId = wantApp.appId; else delete d.appId; d.modified = new Date().toISOString(); }
    if (keys.links?.length) { if (Object.keys(nextLinks).length) d.links = nextLinks; else delete d.links; }
    if (keys.coms?.length) { if (Object.keys(nextComs).length || d.coms !== undefined) d.coms = nextComs; else delete d.coms; }
    if (comsChanged && !appChanged) d.modified = new Date().toISOString();
    if (channels) restoreChannelRefs(project.buildings, dev, channels);
    if (nextState !== undefined) {
      const at = stampAfter(old);
      states.set(dev, Object.keys(nextState).length ? { ...nextState, valuesSchema: VALUES_SCHEMA, savedAt: at, changedAt: at } : {});
    }
    const resetLoaded = (...ks) => { if (d.loaded && typeof d.loaded === 'object') { d.loaded = { ...d.loaded }; for (const k of ks) delete d.loaded[k]; } };
    if (valuesChanged) resetLoaded('parameters');
    if (appChanged) resetLoaded('application', 'parameters', 'groups');
    else if ((keys.links?.length && keys.links.some((k) => canonical(linksOf(was('links', k))) !== canonical(linksOf(want('links', k))))) || commChanged) resetLoaded('groups');
    const out = { ok: true, changedAt: project.modified ?? '', image: undoImage(dev, parts) };
    if (keys.values || keys.app) out.valuesChangedAt = state(dev)?.changedAt ?? '';
    return out;
  }

  const todoFail = (r) => { throw new SessionError(400, r.error, r.params ?? null); };
  function addTodo({ description, status, after } = {}) {
    const d = checkTodoText(description, true);
    if (d.error) todoFail(d);
    const st = checkTodoState(status, 'Open');
    if (st.error) todoFail(st);
    const af = checkTodoAfter(after);
    if (af.error) todoFail(af);
    const at = af.after === undefined ? project.todos.length : project.todos.findIndex((x) => x.id === af.after) + 1;
    if (af.after !== undefined && at === 0) throw new SessionError(404, N_('Aufgabe nicht gefunden.'));
    const todo = { id: '', description: d.text, status: st.status };
    do todo.id = newId(); while (project.todos.some((x) => x.id === todo.id));
    project.todos.splice(at, 0, todo);
    return todo;
  }
  function updateTodo(id, { description, status, objectPath } = {}) {
    const todo = project.todos.find((x) => x.id === id);
    if (!todo) throw new SessionError(404, N_('Aufgabe nicht gefunden.'));
    const d = checkTodoText(description, false);
    if (d.error) todoFail(d);
    const st = checkTodoState(status, undefined);
    if (st.error) todoFail(st);
    const op = checkTodoPath(objectPath);
    if (op.error) todoFail(op);
    if (d.text !== undefined) todo.description = d.text;
    const wasOpen = todo.status !== 'Accomplished';
    if (st.status !== undefined) todo.status = st.status;
    if (wasOpen && todo.status === 'Accomplished') moveAccomplishedTodo(project.todos, id);
    if (op.path === null) delete todo.objectPath; else if (op.path !== undefined) todo.objectPath = op.path;
    return todo;
  }
  function removeTodo(id) {
    const i = project.todos.findIndex((x) => x.id === id);
    if (i < 0) throw new SessionError(404, N_('Aufgabe nicht gefunden.'));
    project.todos.splice(i, 1);
    return { removed: id };
  }
  function restoreTodos({ items } = {}) {
    const r = checkTodoRestore(items);
    if (r.error) todoFail(r);
    const ids = new Set(project.todos.map((x) => x.id));
    if (r.items.some((x) => ids.has(x.todo.id))) throw new SessionError(409, N_('Aufgabe existiert bereits.'));
    insertTodos(project.todos, r.items);
    return { restored: r.items.map((x) => x.todo.id) };
  }

  const dptLists = new Map();
  const dpts = (lang = 'de-DE') => {
    if (!dptLists.has(lang)) dptLists.set(lang, mergeDpts([container.master ? readDpts(masterText(), { lang }) : []]));
    return dptLists.get(lang);
  };

  function modelOfDevices() {
    const results = new Map();
    const modelOf = (d) => {
      if (results.has(d.id)) return results.get(d.id);
      let r = null;
      try {
        const st = state(d.id) ?? {};
        const hit = d.appId ? app(d.pid, d.appId) : null;
        if (hit) {
          const lang = st.lang && hit.app.languages?.includes(st.lang) ? st.lang : hit.app.defaultLanguage;
          const m = instanceModel(templateOf(hit, lang), st.values);
          const values = fullValues(m, st.values);
          r = { model: m, values, visible: visibleComs(m, values) };
        }
      } catch { r = null; }
      results.set(d.id, r);
      return r;
    };
    return modelOf;
  }
  function warm(modelOf, devs) {
    for (const d of [...devs].sort((x, y) => (`${x.pid}/${x.appId}` < `${y.pid}/${y.appId}` ? -1 : `${x.pid}/${x.appId}` > `${y.pid}/${y.appId}` ? 1 : 0))) modelOf(d);
  }
  function associations(gaId) {
    const modelOf = modelOfDevices();
    const ids = new Set(gaAssociations(project, gaId).map((x) => x.device));
    warm(modelOf, project.devices.filter((d) => ids.has(d.id)));
    return associationRows(project, gaId, modelOf);
  }
  function gaLengths(gas = null) {
    const modelOf = modelOfDevices();
    const want = gas ? new Set(gas) : null;
    const involved = want ? new Set([...want].flatMap((id) => gaAssociations(project, id).map((x) => x.device))) : null;
    warm(modelOf, project.devices.filter((d) => (involved ? involved.has(d.id) : true) && Object.values(d.links ?? {}).some((l) => Array.isArray(l) && l.length)));
    return gaLengthsOf(project, modelOf, gas);
  }

  function titledFunctions(v) {
    const one = (f) => {
      if (!f?.channels?.some((c) => !c.title)) return f;
      const modelOf = modelOfDevices();
      const cache = new Map();
      const infoOf = (c) => {
        if (!cache.has(c.device)) {
          let l = null;
          try { const d = project.devices.find((x) => x.id === c.device); const m = d ? modelOf(d) : null; l = m ? modelChannels(m.model, m.values) : null; } catch { }
          cache.set(c.device, l);
        }
        return cache.get(c.device)?.find((x) => x.channel === c.channel);
      };
      return { ...f, channels: f.channels.map((c) => { const t = c.title ? null : infoOf(c)?.title; return t ? { ...c, title: t } : c; }) };
    };
    return Array.isArray(v) ? v.map(one) : one(v);
  }

  const entriesNow = () => entries.map((e) => ({ ...e, usedBy: project.devices.filter((d) => d.pid === e.id).map((d) => d.id) }));

  const unpacked = (hit) => (hit?.zip?.getEntries?.() ?? []).reduce((n, x) => n + (x._data?.byteLength ?? x.header?.size ?? 0), 0);
  function stats() {
    const held = [...apps.values(), ...[...adopted.values()].flatMap((a) => [...a.hits.values()])];
    return { fileSize: bytes.length, apps: pd.apps.size, parsed: held.length, estimate: bytes.length + held.reduce((n, h) => n + unpacked(h), 0) };
  }
  let picture;
  function cover() {
    if (picture !== undefined) return picture;
    picture = null;
    try {
      if (etsProject?.has('project.jpg')) {
        const data = etsProject.read('project.jpg');
        const ct = imageType(data);
        if (ct) picture = { data, ...ct };
      }
    } catch { picture = null; }
    return picture;
  }
  const coverTag = () => { const c = cover(); return c ? c.data.length.toString(36) : null; };
  let etsAppFull = null;
  let etsAppList = null;
  function etsApps() {
    if (!etsAppList) {
      const read = (name) => etsProject.read(name);
      const idOf = (b) => hex(hash('sha1', b)).slice(0, 16);
      etsAppFull = etsProject ? projectEtsApps(etsProject.files, read, { codec, idOf }).apps.map(({ entry }) => entry) : [];
      etsAppList = etsAppFull.map(etsAppPublic);
    }
    return etsAppList;
  }
  const userFiles = model.project?.userFiles ?? [];
  let attachmentList = null;
  const attachments = () => (attachmentList ??= etsProject ? projectAttachments({ userFiles, files: etsProject.files, sizeOf: (n) => etsProject.size?.(n) ?? null }) : []);
  function attachmentBytes(name) {
    if (!attachments().some((a) => a.name === name)) return null;
    const p = attachmentPath(etsProject.files, name);
    try { return p ? etsProject.read(p) : null; } catch { return null; }
  }
  function etsAppBytes(id) {
    etsApps();
    const e = etsAppFull.find((x) => x.id === id);
    try { return e ? etsProject.read(e.raw) : null; } catch { return null; }
  }
  function productFile(pid) {
    const e = byPid.get(pid);
    const appId = e?.source?.kind === 'knxproj' ? e.apps?.[0]?.id : null;
    const b = appId ? pd.build(appId) : null;
    return b ? { buffer: b.buffer, fileName: `${appId}.knxprod`, appId } : null;
  }
  const shareDeviceText = (d) => [deviceAddressText(d), String(d.product?.text ?? '').trim()].filter(Boolean).join(' ');
  function share(deviceIds, { name, now, anonymize } = {}) {
    const warnings = [];
    const ids = [];
    for (const id of Array.isArray(deviceIds) ? deviceIds : []) {
      const d = project.devices.find((x) => x.id === id);
      if (!d) continue;
      const fromFile = d.appId && byPid.has(d.pid) && !adopted.has(d.pid) && pd.apps.has(d.appId);
      if (!fromFile) {
        warnings.push({ code: 'shareProduct', text: N_('Gerät „{device}“: keine Produktdaten aus der Projektdatei – nicht geteilt.'), params: { device: shareDeviceText(d) } });
        continue;
      }
      state(id);
      ids.push(id);
    }
    const files = new Set();
    const used = new Set(ids.map((id) => project.devices.find((x) => x.id === id).appId));
    for (const appId of carriedApps(used, [...pd.h2p.values()].map((hp) => hp.appIds))) for (const f of pd.build(appId)?.files ?? []) files.add(f);
    const refsOf = (appId) => [...pd.h2p.values()].filter((hp) => hp.appIds.includes(appId)).map((hp) => ({
      appId, hp: hp.id, products: [...pd.products.values()].filter((p) => p.hardware === hp.hardware).map((p) => ({ id: p.id, orderNumber: p.orderNumber })),
    }));
    const out = writeShareKnxproj({
      project, deviceIds: ids, name, codec, now, anonymize, t,
      values: (id) => states.get(id)?.values ?? {},
      model: (dev) => templateOf(app(dev.pid, dev.appId), null),
      productRefs: (dev) => chooseProductRef(refsOf(dev.appId), dev),
      productFiles: [...files].map((f) => ({ name: f, raw: container.raw(f), text: () => container.text(f), ...(f === 'knx_master.xml' && { head: container.text(f).slice(0, 6000) }) })),
    });
    if (!out) return null;
    return { ...out, report: { ...out.report, warnings: [...warnings, ...out.report.warnings] } };
  }

  return { project, report, entries: entriesNow, app, state, putState, dpts, associations, gaLengths, titledFunctions, addTodo, updateTodo, removeTodo, restoreTodos, changeApplication, checkApplication, ticketInfo, changeWithTicket, undoState, restoreUndo, stats, cover, coverTag, etsApps, etsAppBytes, attachments, attachmentBytes, productFile, share };
}
