import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { comFunctionText } from '../../../../shared/core/com-settings.js';
import { koEntriesOf, packKoEntries } from '../../../../shared/core/ko-tree.js';
import { appLang } from '../../../../shared/core/knxprod.js';
import { visibleComs } from '../../../../shared/core/upgrade.js';
import { initialValues, restoreOverlay, restoreValues } from '../../../../shared/core/logic.js';
import { sharedInitialValues } from '../../../../shared/core/initial-values.js';
import { activeComRefsKey } from '../../../core/device-tables.js';
import { unpadIds } from '../../../../shared/core/id-zeros.js';
import { splitComObjectRef } from '../../../../shared/core/knxproj-read.js';
import { withModuleInstance } from '../../../../shared/core/knxproj-write-helpers.js';
import { fmt } from '../../../../shared/core/logic.js';
import { late } from './ctx.js';
import { hashValues } from './xml-read.js';
import { cancelDeferred } from './deferred.js';
import { unitOf } from './unit-scope.js';
import { DERIVE_CODE_VERSION, forgetDeviceOrigin, instanceModelFor, KO_TREE_VERSION, ModelDeferred, onCachesRenewed, onDropMemory, READER_VERSION, readDerivedFile, writeDerivedFile } from './derive.js';

const FILE_KEY = { kind: 'com-facts', v: 5, reader: READER_VERSION, code: DERIVE_CODE_VERSION };
const fileOf = (id) => `cofacts-${id}.json`;
const ACTIVE_KEY = { kind: 'ko-active', v: 1, reader: READER_VERSION, code: DERIVE_CODE_VERSION };
const activeFileOf = (id) => `koactive-${id}.json`;
const ACTIVE_MAX = 128;
const DEVICE_MAX = 1024;
const IDLE_MS = 30 * 60_000;
const SHARE_MAX = 64;

export function activeEntries(model, saved, init = undefined, values = undefined, refsKeyKnown = undefined) {
  const base = init ?? initialValues(model);
  let prog = values;
  if (!prog) { prog = Object.create(base); for (const [r, x] of Object.entries(saved ?? {})) prog[r] = x; }
  const coms = {};
  for (const [k, { com, refs }] of visibleComs(model, prog)) {
    coms[k.slice(1)] = JSON.parse(JSON.stringify({ id: com.id, number: com.number, refs: [...refs], flags: com.flags ?? {}, prio: com.prio, size: com.size, dpt: com.dpt }));
  }
  const refsKey = refsKeyKnown ?? crypto.createHash('sha1').update(activeComRefsKey(model, restoreOverlay(model, saved, base))).digest('hex');
  return { refsKey, coms };
}

export function comEntries(model, stValues, appId, keys = [], full = undefined) {
  const values = full ?? restoreValues(model, stValues);
  const visible = visibleComs(model, values);
  const all = [...new Set([...[...visible.keys()].map((k) => k.slice(1)), ...keys])];
  const coms = {};
  let byOid = null;
  for (const k of all) {
    const vis = visible.get(`_${k}`);
    if (!vis && !byOid) byOid = new Map(Object.values(model.coms ?? {}).map((x) => [x.oid, x]));
    const found = vis?.com ?? byOid.get(`${appId}_${k}`) ?? null;
    let text = found?.text ?? '';
    try { text = fmt(model, values, text, found?.tpr); } catch { }
    let fn = found?.fn ?? '';
    try { fn = comFunctionText(model, values, found); } catch { }
    const base = !!found?.tpr && model.lang !== undefined && model.lang === model.defaultLanguage;
    coms[k] = JSON.parse(JSON.stringify({ visible: !!vis, com: found ?? null, text, fn, ...(base && { base: true }) }));
  }
  return coms;
}

export function treeEntries(model, full, appId, lang) {
  try { return JSON.parse(JSON.stringify({ lang, ...packKoEntries(koEntriesOf(model, full, appId)) })); } catch { return null; }
}

export function treeField(model, full, appId, lang) {
  const t = treeEntries(model, full, appId, lang);
  return { tree: t ? { [lang]: t } : {}, treeV: KO_TREE_VERSION };
}
const treeOk = (e) => !!e && e.tree !== undefined && e.treeV === KO_TREE_VERSION;

const hashOf = (values) => crypto.createHash('sha1').update(JSON.stringify(values ?? {})).digest('base64url');
export const activeKeyOf = (pid, stamp, appId, values) => `${pid}|${stamp}|${appId}|${hashValues(values ?? {})}`;
const keyOf = (pid, stamp, appId, lang, values) => `${pid}|${stamp}|${appId}|${lang}|${hashOf(values)}`;

export function createComFacts(ctx) {
  const { readIndexShared, boxOf, localizedTemplate, appStamp, readState, residentTemplate } = late(ctx, 'readIndexShared', 'boxOf', 'localizedTemplate', 'appStamp', 'readState', 'residentTemplate');
  const stores = new Map();
  const stats = { computed: 0, staleServed: 0, marked: 0, renewed: 0, activeComputed: 0, shared: 0 };
  const ref = new WeakRef(stores);
  onCachesRenewed((prj) => { ref.deref()?.delete(prj); });
  onDropMemory((prj) => { ref.deref()?.delete(prj); });

  function storeOf(prj, box) {
    let s = stores.get(prj);
    if (s && s.cipher !== (box?.cipher ?? null)) { stores.delete(prj); s = undefined; }
    if (!s) {
      s = { prj, cipher: box?.cipher ?? null, entries: new Map(), actives: new Map(), gen: new Map(), used: Date.now() };
      stores.set(prj, s);
      arm();
      while (stores.size > 8) stores.delete(stores.keys().next().value);
    }
    s.used = Date.now();
    return s;
  }
  function resolveLang(prj, d, saved, want) {
    let app = null;
    try { app = readIndexShared(prj).find((e) => e.id === d.pid)?.apps?.find((a) => a.id === d.appId) ?? null; } catch { app = null; }
    const pick = (l) => (typeof l === 'string' && l ? l : '');
    if (!app?.defaultLanguage) return pick(saved) || pick(want) || 'de-DE';
    const has = (l) => [app.defaultLanguage, ...(app.languages ?? [])].some((x) => x.toLowerCase() === l.toLowerCase());
    return appLang(app, (pick(saved) && has(pick(saved)) ? pick(saved) : '') || pick(want) || 'de-DE');
  }
  const validEntry = (e) => !!e && typeof e === 'object' && typeof e.key === 'string' && typeof e.pid === 'string' && typeof e.appId === 'string' && e.coms && typeof e.coms === 'object';
  function loadEntry(box, s, id) {
    let e = s.entries.get(id);
    if (e) { s.entries.delete(id); s.entries.set(id, e); return e; }
    const sc = unitOf(ctx, s.prj);
    if (sc?.missing.has(fileOf(id))) return null;
    e = readDerivedFile(box, fileOf(id), FILE_KEY);
    if (!validEntry(e)) { sc?.missing.add(fileOf(id)); return null; }
    remember(s, id, e);
    return e;
  }
  function remember(s, id, e) {
    s.entries.delete(id);
    s.entries.set(id, e);
    while (s.entries.size > DEVICE_MAX) s.entries.delete(s.entries.keys().next().value);
  }
  const bump = (s, id) => { s.gen.set(id, (s.gen.get(id) ?? 0) + 1); };
  function saveEntry(box, s, id, e) {
    bump(s, id);
    unitOf(ctx, s.prj)?.missing.delete(fileOf(id));
    remember(s, id, e);
    writeDerivedFile(box, fileOf(id), FILE_KEY, e);
  }
  const viewOf = (e, keys) => ({
    visible: new Map(keys.map((k) => [k, e.coms[k].visible])),
    com: new Map(keys.map((k) => [k, e.coms[k].com])),
    text: new Map(keys.map((k) => [k, e.coms[k].text])),
    fn: new Map(keys.map((k) => [k, e.coms[k].fn])),
  });
  const hasAll = (e, keys) => keys.every((k) => Object.hasOwn(e.coms, k));
  const sameRef = (e, d, stamp) => e.pid === d.pid && e.appId === d.appId && e.stamp === stamp;
  function stateOf(prj, d, { load }) {
    const templateIn = (lang) => {
      const t = load ? localizedTemplate(prj, d.pid, d.appId, lang) : residentTemplate(prj, d.pid, d.appId, lang);
      if (!t) throw load ? new Error('Vorlage nicht lesbar') : new ModelDeferred();
      return t;
    };
    try {
      const st = readState(prj, d, () => templateIn(undefined), { shared: true }) ?? {};
      return { st, modelOf: (lang) => instanceModelFor(templateIn(lang), st.values ?? {}) };
    } catch { return null; }
  }

  function comFactsOf(prj, d, keys, { resident = false, exact = true, tree = false, share = null } = {}) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    const want = [...new Set([...keys, ...Object.keys(d.links ?? {})])];
    let e = loadEntry(box, s, d.id);
    let noLoad = resident;
    if (!exact && e && sameRef(e, d, stamp) && hasAll(e, keys)) {
      const x = stateOf(prj, d, { load: false });
      const lang = x ? x.st.lang ?? 'de-DE' : e.lang;
      if (lang === e.lang) {
        const keyOk = !x || e.key === keyOf(d.pid, stamp, d.appId, lang, x.st.values);
        if (!e.pending && keyOk) return viewOf(e, keys);
        if (e.pending) {
          if (!x || !residentTemplate(prj, d.pid, d.appId, lang)) { stats.staleServed++; ctx.renewFactsLater?.(prj, [d.id]); return viewOf(e, keys); }
          noLoad = true;
        }
      }
    }
    const x = stateOf(prj, d, { load: !noLoad });
    if (!x) return null;
    const lang = x.st.lang ?? 'de-DE';
    const key = keyOf(d.pid, stamp, d.appId, lang, x.st.values);
    if (e && e.key === key && !e.pending && sameRef(e, d, stamp) && hasAll(e, want) && (!tree || treeOk(e))) return viewOf(e, keys);
    const shareKey = share ? `${key}|${[...want].sort().join(',')}` : null;
    const shared = shareKey ? share.get(shareKey) : null;
    if (shared) {
      stats.shared++;
      e = structuredClone(shared.entry);
      saveEntry(box, s, d.id, e);
      if (shared.active) {
        try {
          if (!activeOf(prj, d, x.st.values ?? {})) saveActive(box, s, d.id, structuredClone(shared.active));
          unitOf(ctx, prj)?.activeOk.add(d.id);
        } catch { }
      }
      ctx.factsFresh?.(prj, d.id);
      return viewOf(e, keys);
    }
    let model;
    try { model = x.modelOf(lang); } catch { return null; }
    if (!model) return null;
    stats.computed++;
    e = { key, pid: d.pid, appId: d.appId, lang, stamp, pending: false, ...computeFacts(prj, d, model, x.st.values, want, lang) };
    saveEntry(box, s, d.id, e);
    if (shareKey) {
      let active = null;
      try { active = activeOf(prj, d, x.st.values ?? {}); } catch { active = null; }
      share.set(shareKey, { entry: structuredClone(e), active: active ? structuredClone(active) : null });
      while (share.size > SHARE_MAX) share.delete(share.keys().next().value);
    }
    ctx.factsFresh?.(prj, d.id);
    return viewOf(e, keys);
  }

  function renewFacts(prj, d) {
    if (!d?.appId || !d.pid) return 'none';
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return 'none';
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    const e = loadEntry(box, s, d.id);
    if (!e) return 'none';
    const x = stateOf(prj, d, { load: false });
    let model = null;
    let lang = null;
    if (x) { lang = x.st.lang ?? 'de-DE'; try { model = x.modelOf(lang); } catch { model = null; } }
    if (x && sameRef(e, d, stamp) && e.key === keyOf(d.pid, stamp, d.appId, lang, x.st.values)) {
      const tree = model && !treeOk(e) ? treeField(model, restoreValues(model, x.st.values, { base: sharedInitialValues(model) }), d.appId, resolveLang(prj, d, null, lang)) : undefined;
      if (e.pending || tree) saveEntry(box, s, d.id, { ...e, pending: false, ...tree });
      if (model) activeFor(prj, d, x.st.values ?? {}, model);
      return 'current';
    }
    if (!x || !model) {
      if (!e.pending) { stats.marked++; saveEntry(box, s, d.id, { ...e, pending: true }); }
      return 'pending';
    }
    stats.computed++;
    stats.renewed++;
    saveEntry(box, s, d.id, { key: keyOf(d.pid, stamp, d.appId, lang, x.st.values), pid: d.pid, appId: d.appId, lang, stamp, pending: false, ...computeFacts(prj, d, model, x.st.values, Object.keys(d.links ?? {}), lang) });
    return 'renewed';
  }
  function exactEntry(prj, d, values) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    const box = boxOf(prj);
    const e = loadEntry(box, storeOf(prj, box), d.id);
    if (!e || e.pending || !sameRef(e, d, stamp) || e.key !== keyOf(d.pid, stamp, d.appId, e.lang, values)) return null;
    return e;
  }
  function exactFactOf(prj, d, key, values) {
    const e = exactEntry(prj, d, values);
    if (!e) return null;
    const f = e.coms[key];
    const id = f?.visible ? f.com?.id : null;
    return typeof id === 'string' && id.startsWith(`${d.appId}_`) ? { f, ref: withModuleInstance(unpadIds(id.slice(d.appId.length + 1))) } : null;
  }
  function factsRefOf(prj, d, key, values) {
    return exactFactOf(prj, d, key, values)?.ref ?? null;
  }
  function factsKeysByRef(prj, d, values) {
    const e = exactEntry(prj, d, values);
    if (!e) return null;
    const out = new Map();
    for (const [key, f] of Object.entries(e.coms)) {
      const id = f?.visible ? f.com?.id : null;
      if (typeof id !== 'string' || !id.startsWith(`${d.appId}_`)) continue;
      const ref = splitComObjectRef(withModuleInstance(unpadIds(id.slice(d.appId.length + 1)))).ref;
      out.set(ref, out.has(ref) ? null : key);
    }
    return out;
  }
  function factsTextsOf(prj, d, key, values, ref) {
    const x = exactFactOf(prj, d, key, values);
    if (!x || x.ref !== ref) return null;
    const c = x.f.com;
    if (!c.tpr) return {};
    if (x.f.base !== true) return null;
    const cut = (s) => (s.length > 255 ? [...s].slice(0, 255).join('') : s);
    const out = {};
    if (c.text?.includes('{{')) out.Text = cut(x.f.text);
    if (c.fn?.includes('{{')) out.FunctionText = cut(x.f.fn);
    return out;
  }
  function markFacts(prj, id) {
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    const e = loadEntry(box, s, id);
    bump(s, id);
    if (e && !e.pending) { stats.marked++; saveEntry(box, s, id, { ...e, pending: true }); }
  }
  function factsPendingOf(prj, id) {
    const box = boxOf(prj);
    return !!loadEntry(box, storeOf(prj, box), id)?.pending;
  }
  function dropFactsFiles(prj, id) {
    const box = boxOf(prj);
    stores.get(prj)?.entries.delete(id);
    stores.get(prj)?.actives.delete(id);
    if (stores.get(prj)) bump(stores.get(prj), id);
    ctx.factsFresh?.(prj, id);
    forgetDeviceOrigin(box, id);
    for (const name of [fileOf(id), activeFileOf(id), `devval-${id}.json`, `device-${id}.json`]) {
      const file = path.join(box.dir, 'cache', name);
      cancelDeferred(file);
      fs.rmSync(file, { force: true });
      fs.rmSync(`${file}.tmp`, { force: true });
    }
  }
  function factsMissing(prj, d) {
    const stamp = d?.appId && d.pid ? appStamp(prj, d.pid, d.appId) : null;
    if (!stamp) return false;
    const box = boxOf(prj);
    const e = loadEntry(box, storeOf(prj, box), d.id);
    return !e || !!e.pending || !sameRef(e, d, stamp) || !treeOk(e);
  }
  const validActive = (e) => !!e && typeof e === 'object' && typeof e.key === 'string' && typeof e.pid === 'string' && typeof e.appId === 'string' && typeof e.refsKey === 'string' && e.coms && typeof e.coms === 'object';
  function rememberActive(s, id, e) {
    s.actives.delete(id);
    s.actives.set(id, e);
    while (s.actives.size > ACTIVE_MAX) s.actives.delete(s.actives.keys().next().value);
  }
  function loadActive(box, s, id) {
    const m = s.actives.get(id);
    if (m) return m;
    const sc = unitOf(ctx, s.prj);
    if (sc?.missing.has(activeFileOf(id))) return null;
    const e = readDerivedFile(box, activeFileOf(id), ACTIVE_KEY);
    if (!validActive(e)) { sc?.missing.add(activeFileOf(id)); return null; }
    rememberActive(s, id, e);
    return e;
  }
  function saveActive(box, s, id, e) {
    unitOf(ctx, s.prj)?.missing.delete(activeFileOf(id));
    rememberActive(s, id, e);
    writeDerivedFile(box, activeFileOf(id), ACTIVE_KEY, e);
  }
  function activeOf(prj, d, saved) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    const box = boxOf(prj);
    const e = loadActive(box, storeOf(prj, box), d.id);
    return e && e.pid === d.pid && e.appId === d.appId && e.stamp === stamp && e.key === activeKeyOf(d.pid, stamp, d.appId, saved) ? e : null;
  }
  function storeActive(prj, d, saved, model, { init, values, refsKey } = {}) {
    const stamp = d?.appId && d.pid ? appStamp(prj, d.pid, d.appId) : null;
    if (!stamp) return null;
    stats.activeComputed++;
    const a = activeEntries(model, saved, init ?? sharedInitialValues(model), values, refsKey);
    const e = { key: activeKeyOf(d.pid, stamp, d.appId, saved), pid: d.pid, appId: d.appId, stamp, refsKey: a.refsKey, coms: a.coms };
    const box = boxOf(prj);
    saveActive(box, storeOf(prj, box), d.id, e);
    return e;
  }
  function activeFor(prj, d, saved, model, opts) {
    try { return activeOf(prj, d, saved) ?? storeActive(prj, d, saved, model, opts); } catch { return null; }
  }
  function activeMissing(prj, d) {
    try {
      if (!d?.appId || !d.pid || !appStamp(prj, d.pid, d.appId)) return false;
      if (unitOf(ctx, prj)?.activeOk.has(d.id)) return false;
      return !activeOf(prj, d, readState(prj, d)?.values ?? {});
    } catch { return false; }
  }
  function activeEnsure(prj, d) {
    const x = stateOf(prj, d, { load: true });
    if (!x) return null;
    const saved = x.st.values ?? {};
    const e = activeOf(prj, d, saved);
    if (e) return e;
    const model = x.modelOf(x.st.lang ?? 'de-DE');
    return model ? storeActive(prj, d, saved, model) : null;
  }
  function activeRekey(prj, d, oldValues, newValues) {
    const e = activeOf(prj, d, oldValues);
    if (!e) return false;
    const key = activeKeyOf(e.pid, e.stamp, e.appId, newValues);
    if (key === e.key) return true;
    const box = boxOf(prj);
    saveActive(box, storeOf(prj, box), d.id, { ...e, key });
    return true;
  }
  function computeFacts(prj, d, model, saved, keys, lang) {
    const init = sharedInitialValues(model);
    const full = restoreValues(model, saved, { base: init });
    const coms = comEntries(model, saved, d.appId, keys, full);
    try { if (activeOf(prj, d, saved ?? {}) ?? storeActive(prj, d, saved ?? {}, model, { init })) unitOf(ctx, prj)?.activeOk.add(d.id); } catch { }
    return { coms, ...treeField(model, full, d.appId, resolveLang(prj, d, null, lang)) };
  }

  function koTreeOf(prj, d, { lang: want } = {}) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    let saved = null;
    try { saved = readState(prj, d)?.lang ?? null; } catch { saved = null; }
    const target = resolveLang(prj, d, saved, want);
    const pending = !!loadEntry(box, s, d.id)?.pending;
    if (!comFactsOf(prj, d, [], { exact: pending })) return null;
    const e = loadEntry(box, s, d.id);
    if (!e) return null;
    if (treeOk(e) && e.tree[target]) return e.tree[target];
    const x = stateOf(prj, d, { load: true });
    if (!x) return null;
    let model;
    try { model = x.modelOf(target); } catch { return null; }
    if (!model) return null;
    const tree = treeEntries(model, restoreValues(model, x.st.values, { base: sharedInitialValues(model) }), d.appId, target);
    if (tree && e.key === keyOf(d.pid, stamp, d.appId, e.lang, x.st.values)) saveEntry(box, s, d.id, { ...e, tree: { ...(treeOk(e) ? e.tree : {}), [target]: tree }, treeV: KO_TREE_VERSION });
    return tree;
  }

  function factsGather(prj, d) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    const e = loadEntry(box, s, d.id);
    const keys = Object.keys(d.links ?? {});
    const x = stateOf(prj, d, { load: false });
    const mark = { s, n: s.gen.get(d.id) ?? 0, xml: !x };
    const item = { id: d.id, pid: d.pid, appId: d.appId, stamp, keys };
    if (!x) return { item: { ...item, xml: true }, mark };
    const lang = x.st.lang ?? 'de-DE';
    if (e && !e.pending && e.key === keyOf(d.pid, stamp, d.appId, lang, x.st.values) && sameRef(e, d, stamp) && hasAll(e, keys) && treeOk(e)) return null;
    return { item: { ...item, state: { values: x.st.values, lang } }, mark };
  }
  function factsSnapshot(prj, d, state = null) {
    if (!d?.appId || !d.pid) return null;
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp) return null;
    let values;
    let lang;
    let model;
    if (state) {
      ({ values, lang } = state);
      const t = localizedTemplate(prj, d.pid, d.appId, lang);
      model = t ? instanceModelFor(t, values ?? {}) : null;
    } else {
      const x = stateOf(prj, d, { load: true });
      if (!x) return null;
      values = x.st.values;
      lang = x.st.lang ?? 'de-DE';
      model = x.modelOf(lang);
    }
    if (!model) return null;
    stats.computed++;
    const f = computeFacts(prj, d, model, values, Object.keys(d.links ?? {}), lang);
    const a = activeOf(prj, d, values ?? {});
    return { id: d.id, entry: { key: keyOf(d.pid, stamp, d.appId, lang, values), pid: d.pid, appId: d.appId, lang, stamp, pending: false, ...f }, active: a ? { ...a } : null };
  }
  function factsAdopt(prj, d, r, mark) {
    const e = r?.entry;
    if (!e || !d?.appId || d.pid !== e.pid || d.appId !== e.appId) return 'changed';
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    if (s !== mark.s || (s.gen.get(d.id) ?? 0) !== mark.n) return 'changed';
    const stamp = appStamp(prj, d.pid, d.appId);
    if (!stamp || stamp !== e.stamp) return 'changed';
    const x = stateOf(prj, d, { load: false });
    if (x ? keyOf(d.pid, stamp, d.appId, x.st.lang ?? 'de-DE', x.st.values) !== e.key : !mark.xml) return 'changed';
    const cur = loadEntry(box, s, d.id);
    const exact = !!cur && !cur.pending && cur.key === e.key && sameRef(cur, d, stamp) && treeOk(cur) && hasAll(cur, Object.keys(d.links ?? {}));
    if (!exact) { stats.renewed++; saveEntry(box, s, d.id, e); }
    if (r.active && r.active.key && loadActive(box, s, d.id)?.key !== r.active.key) saveActive(box, s, d.id, r.active);
    ctx.factsFresh?.(prj, d.id);
    return exact ? 'current' : 'adopted';
  }

  function factsSame(prj, d, mark) {
    if (!d?.appId || !d.pid) return false;
    const s = storeOf(prj, boxOf(prj));
    return s === mark.s && (s.gen.get(d.id) ?? 0) === mark.n && appStamp(prj, d.pid, d.appId) === mark.stamp;
  }

  function primeNewDeviceFacts(prj, d) {
    if (!d?.appId || !d.pid) return false;
    try {
      if (!comFactsOf(prj, { ...d, links: {} }, [], { exact: true, tree: true })) return false;
      return !activeMissing(prj, d) || !!activeEnsure(prj, d);
    } catch { return false; }
  }

  function cloneFacts(prj, fromId, toId) {
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    const e = loadEntry(box, s, fromId);
    if (e && !e.pending) saveEntry(box, s, toId, structuredClone(e));
    const a = loadActive(box, s, fromId);
    if (a) saveActive(box, s, toId, structuredClone(a));
  }

  function primeComFacts(prj, items) {
    const box = boxOf(prj);
    const s = storeOf(prj, box);
    for (const it of items) {
      const stamp = appStamp(prj, it.pid, it.appId);
      if (!stamp) continue;
      if (it.coms) saveEntry(box, s, it.id, { key: keyOf(it.pid, stamp, it.appId, it.lang, it.values), pid: it.pid, appId: it.appId, lang: it.lang, stamp, pending: false, coms: it.coms, ...(it.tree !== undefined && { tree: it.tree, treeV: it.treeV }) });
      if (it.active) saveActive(box, s, it.id, { key: activeKeyOf(it.pid, stamp, it.appId, it.values), pid: it.pid, appId: it.appId, stamp, refsKey: it.active.refsKey, coms: it.active.coms });
    }
  }

  let timer = null;
  function arm() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const t = Date.now();
      for (const [k, s] of [...stores]) if (t - s.used >= IDLE_MS) stores.delete(k);
      if (stores.size) arm();
    }, 5 * 60_000);
    timer.unref?.();
  }

  function releaseFacts({ keep = new Set(), idleMs = 0 } = {}) {
    const t = Date.now();
    let n = 0;
    for (const [prj, s] of stores) {
      if (keep.has(prj) || t - s.used < idleMs) continue;
      if (!s.entries.size && !s.actives.size) continue;
      s.entries.clear();
      s.actives.clear();
      n++;
    }
    return n;
  }

  return { releaseFacts, comFactsOf, koTreeOf, factsRefOf, factsKeysByRef, factsTextsOf, renewFacts, markFacts, dropFactsFiles, factsPendingOf, factsMissing, factsGather, factsSnapshot, factsAdopt, factsSame, cloneFacts, primeNewDeviceFacts, comFactsStats: stats, primeComFacts, activeOf, activeFor, activeMissing, activeEnsure, activeRekey, storeActive };
}
