
import { initialValues, restoreValues, expand, stateMemo, requireDeviceModel, VALUES_SCHEMA } from './logic.js';
import { format, N_ } from './i18n.js';
import { textWarning, paramStored, zeroTerminated, DEFAULT_CHARSET } from './charset.js';
import { floatFormatText } from './format.js';
import { comRef, hasComSettings, comSettingsAttrs, comName, comFunctionText } from './com-settings.js';
import { comKey } from './group-addresses.js';
import { resolveModelKey, unpadIds } from './id-zeros.js';
import { calcIndex, setWithCalcs } from './calc/plan.js';
import { sameOutput } from './calc/inline.js';

const GERMAN = (text, params) => format(text, params);

function suffixOf(id, appId) {
  const pre = appId + '_';
  return typeof id === 'string' && id.startsWith(pre) ? id.slice(appId.length) : null;
}

const REF_RE = /^(.*?)_(?:U?P|O)-[^_]+_R-([^_]+)$/;
function refParts(suffix) {
  const m = typeof suffix === 'string' ? REF_RE.exec(suffix) : null;
  return m ? { scope: unpadIds(m[1]), n: m[2].replace(/^0+(?=[0-9])/, '') } : null;
}

function refIndex(items, appId) {
  const out = new Map();
  for (const id of Object.keys(items ?? {})) {
    const p = refParts(suffixOf(id, appId));
    if (!p) continue;
    if (!out.has(p.scope)) out.set(p.scope, new Map());
    const s = out.get(p.scope);
    if (!s.has(p.n)) s.set(p.n, []);
    s.get(p.n).push(id);
  }
  return out;
}

function refMatcher(oldItems, oldAppId, newItems, newAppId) {
  const oldIdx = refIndex(oldItems, oldAppId);
  const newIdx = refIndex(newItems, newAppId);
  return (oldId) => {
    const sfx = suffixOf(oldId, oldAppId);
    if (sfx === null) return null;
    const sameKey = resolveModelKey(newItems, newAppId + sfx);
    const same = sameKey ?? null;
    const p = refParts(sfx);
    if (!p) return same;
    const cand = newIdx.get(p.scope)?.get(p.n) ?? [];
    const oldCount = oldIdx.get(p.scope)?.get(p.n)?.length ?? 0;
    if (cand.length === 1 && oldCount <= 1) return cand[0];
    return same && cand.includes(same) ? same : null;
  };
}

const sizeOf = (c) => String(c?.size ?? '').trim().toLowerCase();

function comMatcher(oldModel, newModel) {
  const match = refMatcher(oldModel?.coms, oldModel?.id ?? '', newModel.coms, newModel.id);
  return (oldId) => {
    const m = match(oldId);
    return m && sizeOf(oldModel.coms[oldId]) === sizeOf(newModel.coms[m]) ? m : null;
  };
}

const oidKey = (model, c) => suffixOf(c.oid, model.id) ?? c.oid;

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const range = (t) => `${finite(t.min) ? t.min : '…'}–${finite(t.max) ? t.max : '…'}`;

export function checkValue(type, value, t = GERMAN) {
  if (!type) return null;
  const v = String(value);
  switch (type.kind) {
    case 'enum':
      if (Array.isArray(type.enums) && !type.enums.some((e) => String(e.v) === v)) return t('keine Auswahlmöglichkeit mehr');
      return null;
    case 'number': case 'checkbox': case 'float': case 'time': {
      const n = v.trim() === '' ? NaN : Number(v);
      if (!Number.isFinite(n)) return t('keine Zahl');
      if ((type.kind === 'number' || type.kind === 'checkbox') && !Number.isInteger(n)) return t('keine ganze Zahl');
      if ((finite(type.min) && n < type.min) || (finite(type.max) && n > type.max)) return t('erlaubt {range}', { range: range(type) });
      return null;
    }
    default:
      return null;
  }
}

export function valueWarning(type, value, t = GERMAN, { charset = DEFAULT_CHARSET, stored = true, zeroTerminate = false } = {}) {
  if (type?.kind !== 'text') return null;
  return textWarning(String(value ?? ''), finite(type.size) ? Math.floor(type.size / 8) : undefined, charset, { t, stored, zeroTerminate });
}

export function migrateValues(oldModel, newModel, values, { t = GERMAN, charset, defaults, match: given } = {}) {
  const out = { values: {}, mapped: [], dropped: [], warnings: [] };
  const oldParams = oldModel?.params ?? {};
  const newParams = newModel.params ?? {};
  const assigned = new Map();
  const match = given ?? refMatcher(oldParams, oldModel?.id ?? '', newParams, newModel.id);
  const zeroTerminate = zeroTerminated(newModel);

  for (const [ref, raw] of Object.entries(values ?? {})) {
    const value = String(raw);
    const old = oldParams[ref];
    const text = old?.text || old?.name || '';
    const display = valueText(oldModel, ref, value);
    const drop = (reason) => out.dropped.push({ ref, text, value, display, reason });

    const target = match(ref);
    if (!target) { drop(t('gibt es in der neuen Version nicht')); continue; }

    const p = newParams[target];
    const why = checkValue(newModel.types?.[p.type], value, t);
    if (why) { drop(t('in der neuen Version ungültig ({reason})', { reason: why })); continue; }

    const prev = assigned.get(target);
    if (prev && prev.value !== value) { drop(t('Parameter bereits mit „{value}“ übernommen', { value: valueText(oldModel, prev.from, prev.value) })); continue; }
    assigned.set(target, { value, from: ref });
    out.mapped.push({ from: ref, to: target });
    const warning = valueWarning(newModel.types?.[p.type], value, t, { charset, stored: paramStored(newModel, target), zeroTerminate });
    if (warning) out.warnings.push({ ref, to: target, text, value, display, reason: warning });

    if (String((defaults ? defaults[target] : newParams[target].value) ?? '') !== value) out.values[target] = value;
  }
  return out;
}

export function transferDefaults(oldModel, newModel, values, m, { defaults = initialValues(newModel), match: given, oldFull } = {}) {
  const oldParams = oldModel?.params ?? {};
  const oldIds = Object.keys(oldParams);
  if (!oldIds.length) return m;
  const newParams = newModel.params ?? {};
  const match = given ?? refMatcher(oldParams, oldModel.id ?? '', newParams, newModel.id);
  const full = oldFull ?? fullValues(oldModel, values ?? {});
  const taken = new Set(m.mapped.map((x) => x.to));
  const saved = values ?? {};
  let out = null;
  for (const from of oldIds) {
    if (Object.hasOwn(saved, from)) continue;
    const old = full[from];
    if (old === undefined) continue;
    const to = match(from);
    if (!to || taken.has(to)) continue;
    const value = String(old);
    if (checkValue(newModel.types?.[newParams[to]?.type], value)) continue;
    taken.add(to);
    if (String(defaults[to] ?? '') === value || (newModel.types && sameOutput(newModel, to, defaults[to], value))) continue;
    out ??= { ...m, values: { ...m.values } };
    out.values[to] = value;
  }
  return out ?? m;
}

export function transferCalcs(oldModel, model, values, m, { defaults, calc, t = GERMAN, oldFull, keep = false, prep = null, seed = null, frozen = null, match = null } = {}) {
  if (typeof calc !== 'function' || !model.calcs?.length) return m;
  const oldParams = oldModel?.params ?? {};
  const { entries, plain } = prep ?? transferEntries(oldModel, model, values, m, { oldFull, ...(match && { match }) });
  const r = setWithCalcs(model, defaults, entries, calc, { keep, seed, frozen });
  if (!r.written.size && !r.failed.length && !r.skipped.length && !r.blocked.size) return m;
  const idx = calcIndex(model);
  const out = { ...m, values: { ...m.values }, touched: [], blocked: r.blocked };
  const lost = keep ? [] : r.failed.filter((e) => !e.saved && !r.written.has(e.to)).map((e) => e.to);
  for (const ref of new Set([...r.written, ...r.failed.filter((e) => e.saved).map((e) => e.to), ...lost])) {
    if (keep && plain.has(ref) && !r.computed.has(ref) && !idx.has(ref)) continue;
    out.touched.push(ref);
    const v = r.wrote.has(ref) ? r.wrote.get(ref) : defaults[ref];
    if (String(v ?? '') !== String(defaults[ref] ?? '')) out.values[ref] = String(v);
    else delete out.values[ref];
  }
  if (r.skipped.length) {
    out.warnings = [...(out.warnings ?? m.warnings)];
    for (const { entry: e, n } of r.skipped) {
      const old = oldParams[e.from];
      out.warnings.push({ ref: e.from, to: e.to, text: old?.text || old?.name || '', value: e.value, display: valueText(oldModel, e.from, e.value),
        reason: n === 1 ? t('eine Berechnung konnte nicht ausgeführt werden; die davon abhängigen Werte bleiben auf dem Standard bzw. dem vorigen Wert')
          : t('{n} Berechnungen konnten nicht ausgeführt werden; die davon abhängigen Werte bleiben auf dem Standard bzw. dem vorigen Wert', { n }), calcSkipped: n });
    }
  }
  if (keep) { out.calcFailed = r.failed; return out; }
  const failed = r.failed.filter((e) => e.saved);
  if (failed.length) {
    const bad = new Set(failed.map((e) => e.from));
    out.mapped = m.mapped.filter((x) => !bad.has(x.from));
    out.warnings = (out.warnings ?? m.warnings).filter((x) => !bad.has(x.ref) || x.calcSkipped);
    out.dropped = [...m.dropped];
    for (const e of failed) {
      const old = oldParams[e.from];
      out.dropped.push({ ref: e.from, text: old?.text || old?.name || '', value: e.value, display: valueText(oldModel, e.from, e.value), reason: t('Berechnung beim Übernehmen fehlgeschlagen') });
    }
  }
  return out;
}

export function transferEntries(oldModel, model, values, m, { oldFull, match: given } = {}) {
  const oldParams = oldModel?.params ?? {};
  const oldIds = Object.keys(oldParams);
  const full = oldFull ?? (oldIds.length ? fullValues(oldModel, values) : {});
  const savedTo = new Map(m.mapped.map((x) => [x.from, x.to]));
  const taken = new Set(savedTo.values());
  const match = given ?? refMatcher(oldParams, oldModel?.id ?? '', model.params ?? {}, model.id);
  const entries = [];
  const plain = new Set();
  for (const from of oldIds) {
    if (savedTo.has(from)) { entries.push({ from, to: savedTo.get(from), value: String(values[from]), saved: true }); continue; }
    if (Object.hasOwn(values ?? {}, from) || full[from] === undefined) continue;
    const to = match(from);
    if (!to || taken.has(to)) continue;
    const value = String(full[from]);
    if (checkValue(model.types?.[model.params[to]?.type], value)) continue;
    taken.add(to);
    plain.add(to);
    entries.push({ from, to, value, saved: false });
  }
  for (const x of m.mapped) if (!Object.hasOwn(oldParams, x.from)) entries.push({ ...x, value: String(values[x.from]), saved: true });
  return { entries, plain };
}

export function prepareRecalc(model, values, { defaults = initialValues(model) } = {}) {
  const saved = {};
  for (const ref of Object.keys(model.params ?? {})) if (Object.hasOwn(values, ref) && String(values[ref]) !== String(defaults[ref] ?? '')) saved[ref] = String(values[ref]);
  const m = migrateValues(model, model, saved, { defaults });
  const bad = m.dropped.map((d) => d.ref);
  const prep = transferEntries(model, model, saved, m, { oldFull: values, match: (id) => (Object.hasOwn(model.params, id) ? id : null) });
  return { values, defaults, m, prep, seed: bad.length ? Object.fromEntries(bad.map((r) => [r, saved[r]])) : null, frozen: bad.length ? new Set(bad) : null };
}
export function planRecalc(model, values, { defaults, calc = null, prep: given = null } = {}) {
  const p = given ?? prepareRecalc(model, values, defaults ? { defaults } : {});
  const m = transferCalcs(model, model, {}, p.m, { defaults: p.defaults, calc, keep: true, prep: p.prep, seed: p.seed, frozen: p.frozen });
  const changes = [];
  for (const ref of m.touched ?? []) {
    const nv = String(m.values[ref] ?? p.defaults[ref] ?? '');
    if (!sameOutput(model, ref, p.values[ref], nv)) changes.push([ref, nv]);
  }
  const skipped = m.warnings.filter((w) => w.calcSkipped).map((w) => ({ ref: w.to, n: w.calcSkipped }));
  for (const [ref, n] of m.blocked ?? []) skipped.push({ ref, n });
  return { changes, failed: (m.calcFailed ?? []).map((e) => e.to), skipped };
}

export const TRANSFER_PASSES = 3;

export function transferToTemplate(oldModel, newTemplate, values, { inst, calc = null, oldFull: givenFull, progress = null, ...opts } = {}) {
  if (typeof inst !== 'function') throw new Error('transferToTemplate: inst (instantiate bzw. Zwischenspeicher) fehlt');
  let model = inst(newTemplate, {});
  const oldFull = givenFull ?? (oldModel?.params && Object.keys(oldModel.params).length ? fullValues(oldModel, values ?? {}) : {});
  for (let pass = 1; ; pass++) {
    progress?.({ step: 'plan', done: pass, total: TRANSFER_PASSES });
    const defaults = initialValues(model);
    const match = refMatcher(oldModel?.params ?? {}, oldModel?.id ?? '', model.params ?? {}, model.id);
    const m = transferCalcs(oldModel, model, values, transferDefaults(oldModel, model, values, migrateValues(oldModel, model, values, { ...opts, defaults, match }), { defaults, match, oldFull }),
      { defaults, calc, t: opts.t, oldFull, match });
    const next = inst(newTemplate, m.values);
    const stable = next.instanceKey === model.instanceKey;
    if (stable || pass >= TRANSFER_PASSES) return { ...m, model: next, passes: pass, stable };
    model = next;
  }
}

export function migrateView(oldAppId, newAppId, view) {
  const re = (id) => {
    const s = suffixOf(id, oldAppId);
    return s === null ? undefined : newAppId + s;
  };
  const v = view ?? {};
  const out = {};
  if (v.lang !== undefined) out.lang = v.lang;
  if (v.tab !== undefined) out.tab = v.tab;
  const page = re(v.page);
  if (page) out.page = page;
  if (Array.isArray(v.expanded)) { out.expanded = v.expanded.map(re).filter(Boolean); if (v.expandedInit === true) out.expandedInit = true; }
  const memSeg = re(v.memSeg);
  if (memSeg) out.memSeg = memSeg;
  if (v.split && typeof v.split === 'object') {
    const split = {};
    if (v.split.tab !== undefined) split.tab = v.split.tab;
    const sp = re(v.split.page);
    if (sp) split.page = sp;
    const sm = re(v.split.memSeg);
    if (sm) split.memSeg = sm;
    if (Array.isArray(v.split.expanded)) { split.expanded = v.split.expanded.map(re).filter(Boolean); if (v.split.expandedInit === true) split.expandedInit = true; }
    out.split = split;
  }
  return out;
}

export function fullValues(model, saved) {
  return restoreValues(model, saved);
}

export function visibleComs(model, values, nodes = model.dynamic, out = new Map(), memo = stateMemo(model, values)) {
  if (nodes === model.dynamic) requireDeviceModel(model);
  for (const n of expand(nodes, values, [], memo)) {
    if (n.t === 'co') {
      const c = model.coms?.[n.ref];
      const key = c ? suffixOf(c.oid, model.id) ?? c.oid : null;
      if (!key) continue;
      if (!out.has(key)) out.set(key, { com: c, refs: new Set() });
      out.get(key).refs.add(c.id);
    } else if (n.children) visibleComs(model, values, n.children, out, memo);
  }
  return out;
}

export function hiddenLinks(model, beforeValues, afterValues, links, afterModel = model) {
  if (!model || !links || !Object.keys(links).length) return [];
  const after = visibleComs(afterModel ?? model, afterValues);
  const out = [];
  for (const [key, { com }] of visibleComs(model, beforeValues)) {
    const k = key.replace(/^_/, '');
    const gas = links[k];
    if (!Array.isArray(gas) || !gas.length || after.has(key)) continue;
    out.push({ com: k, number: com.number, text: comName(model, beforeValues, com), fn: comFunctionText(model, beforeValues, com), gas: [...gas] });
  }
  return out.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.com.localeCompare(b.com));
}

export function comTransfer(oldModel, oldValues, newModel, newValues) {
  const before = visibleComs(oldModel, oldValues);
  const after = visibleComs(newModel, newValues);
  const match = comMatcher(oldModel, newModel);
  const target = (refId) => {
    const m = match(refId);
    if (!m) return null;
    const nc = newModel.coms[m];
    const key = oidKey(newModel, nc);
    const vis = after.get(key);
    if (vis?.refs.has(m)) return { ref: m, key, visible: true };
    const alt = vis ? [...vis.refs].find((x) => sizeOf(newModel.coms[x]) === sizeOf(nc)) : null;
    return alt ? { ref: alt, key, visible: true } : { ref: m, key, visible: false };
  };
  const keyTarget = (key) => {
    const refs = before.has(key) ? [...before.get(key).refs] : Object.values(oldModel.coms ?? {}).filter((c) => oidKey(oldModel, c) === key).map((c) => c.id);
    let found = null;
    for (const r of refs) {
      const x = target(r);
      if (x?.visible) return x;
      found ??= x;
    }
    return found;
  };
  return { before, after, target, keyTarget };
}

export function droppedComs(oldModel, oldValues, newModel, newValues, { linked = new Set(), transfer } = {}) {
  const { before, keyTarget } = transfer ?? comTransfer(oldModel, oldValues, newModel, newValues);
  const out = [];
  for (const [key, { com: c, refs }] of before) {
    if (keyTarget(key)?.visible) continue;
    out.push({ ref: c.id, number: c.number, text: comName(oldModel, oldValues, c) ?? '', fn: comFunctionText(oldModel, oldValues, c) ?? '', linked: [...refs].some((r) => linked.has(r)) || linked.has(c.oid) });
  }
  const oldComs = Object.values(oldModel.coms ?? {});
  const newKeys = new Set(Object.values(newModel.coms ?? {}).map((c) => oidKey(newModel, c)));
  const hidden = new Map();
  for (const id of linked) {
    const c = oldModel.coms?.[id] ?? oldComs.find((x) => x.oid === id) ?? null;
    const key = c ? oidKey(oldModel, c) : suffixOf(id, oldModel.id);
    if (!key || before.has(key) || hidden.has(key)) continue;
    if (c ? keyTarget(key) : newKeys.has(key)) continue;
    hidden.set(key, { ref: c?.id ?? id, number: c?.number ?? null, text: c ? comName(oldModel, oldValues, c) ?? '' : '', fn: c ? comFunctionText(oldModel, oldValues, c) ?? '' : '', linked: true, hidden: true });
  }
  out.push(...hidden.values());
  return out.sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
}

export function relinkedComs(links, transfer) {
  const out = [];
  for (const [key, list] of Object.entries(links ?? {})) {
    if (!Array.isArray(list) || !list.length) continue;
    const x = transfer.keyTarget(`_${key}`);
    const to = x ? x.key.replace(/^_/, '') : null;
    if (to && to !== key) out.push({ from: key, to });
  }
  return out;
}

export function relinkComs(device, relink) {
  if (!relink?.length || !device.links) return;
  const to = new Map(relink.map((r) => [r.from, r.to]));
  const out = {};
  for (const [k, list] of Object.entries(device.links)) {
    const nk = to.get(k) ?? k;
    out[nk] = [...new Set([...(out[nk] ?? []), ...list])];
  }
  device.links = out;
}

export const COMPAT = ['same', 'upgrade', 'incompatible', 'revert', 'downgrade'];
const makerOf = (x) => /^(M-[0-9A-F]{4})_/i.exec(String(x?.id ?? ''))?.[1].toUpperCase() ?? null;
const num = (v) => (v === undefined || v === null || String(v).trim() === '' ? NaN : Number(v));
const sameApp = (x, y) => makerOf(x) !== null && makerOf(x) === makerOf(y) && Number.isFinite(num(x.number)) && num(x.number) === num(y.number);

function upgradePath(from, to, replacesOf) {
  const seen = new Set([to]);
  const queue = [to];
  while (queue.length) {
    const v = queue.shift();
    for (const r of replacesOf.get(v) ?? []) {
      if (r === from) return true;
      if (r > from && r < v && replacesOf.has(r) && !seen.has(r)) { seen.add(r); queue.push(r); }
    }
  }
  return false;
}

export function compatibility(cur, next, known = []) {
  if (!cur || !next) return 'incompatible';
  const a = num(cur.version);
  const b = num(next.version);
  if (!sameApp(cur, next) || !Number.isFinite(a) || !Number.isFinite(b)) return 'incompatible';
  if (a === b) return 'same';
  const replacesOf = new Map();
  for (const x of [cur, next, ...(known ?? [])]) {
    if (!x || !sameApp(cur, x) || !Number.isFinite(num(x.version))) continue;
    const v = num(x.version);
    if (!replacesOf.has(v)) replacesOf.set(v, new Set());
    for (const r of x.replaces ?? []) if (Number.isFinite(Number(r))) replacesOf.get(v).add(Number(r));
  }
  if (b > a) return upgradePath(a, b, replacesOf) ? 'upgrade' : 'incompatible';
  return upgradePath(b, a, replacesOf) ? 'revert' : 'downgrade';
}

export function changeWays(compat) {
  if (compat === 'upgrade' || compat === 'same') return { migrate: 'recommended', reset: 'allowed', preselect: 'migrate' };
  if (compat === 'revert') return { migrate: 'risky', reset: 'recommended', preselect: 'reset' };
  return { migrate: 'impossible', reset: 'recommended', preselect: 'reset' };
}

export function resetValues(oldModel, values, { t = GERMAN } = {}) {
  const out = { values: {}, mapped: [], dropped: [], warnings: [] };
  const seen = new Set();
  for (const [ref, raw] of Object.entries(values ?? {})) {
    const value = String(raw);
    const old = oldModel?.params?.[ref];
    const key = `${old?.pid ?? ref}|${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.dropped.push({ ref, text: old?.text || old?.name || '', value, display: valueText(oldModel, ref, value), reason: t('ohne Migration auf den Standardwert gesetzt') });
  }
  return out;
}

export function comRefMapper({ oldAppId, oldModel = null, newModel, newValues = null, transfer = null }) {
  const appId = newModel.id;
  const tr = transfer ?? (oldModel ? comTransfer(oldModel, fullValues(oldModel, {}), newModel, newValues ?? fullValues(newModel, {})) : null);
  return (ref) => {
    const oldId = resolveModelKey(oldModel?.coms, `${oldAppId}_${ref}`) ?? `${oldAppId}_${ref}`;
    const newId = resolveModelKey(newModel.coms, `${appId}_${ref}`);
    const to = oldModel?.coms?.[oldId] ? tr.target(oldId)?.ref : (newId ?? null);
    const nref = to ? comRef(appId, to) : null;
    return nref ? { ref: nref, key: comKey(appId, newModel.coms[to].oid) ?? nref.replace(/_R-[^_]+$/, '') } : null;
  };
}

export function moveComSettings(src, { oldAppId, oldModel, oldValues = null, newModel, newValues, coms = [], transfer, discard = false }) {
  const target = discard ? () => null : comRefMapper({ oldAppId, oldModel, newModel, newValues, transfer });
  const keyOfRef = (ref) => { const c = oldModel?.coms?.[resolveModelKey(oldModel?.coms, `${oldAppId}_${ref}`)]; return c ? comKey(oldAppId, c.oid) : ref.replace(/_R-\d+$/, ''); };
  const dropped = new Set(coms.map((c) => { const x = oldModel?.coms?.[c.ref]; return x ? comKey(oldAppId, x.oid) : comKey(oldAppId, c.ref) ?? c.ref; }));
  const nextComs = {};
  const lost = new Map();
  let byOid = null;
  for (const [ref, s] of Object.entries(src ?? {})) {
    if (!hasComSettings(s)) continue;
    const key = keyOfRef(ref);
    const to = target(ref);
    if (to) { if (!nextComs[to.ref]) nextComs[to.ref] = s; continue; }
    if (lost.has(key) || (!discard && dropped.has(key))) continue;
    byOid ??= new Map(Object.values(oldModel?.coms ?? {}).map((x) => [x.oid, x]));
    const c = byOid.get(`${oldAppId}_${key}`);
    lost.set(key, { com: key, number: c?.number ?? null, text: c ? comName(oldModel, oldValues ?? {}, c) ?? '' : '', fn: c ? comFunctionText(oldModel, oldValues ?? {}, c) ?? '' : '', settings: Object.keys(comSettingsAttrs(s)) });
  }
  return { nextComs, comSettings: [...lost.values()].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity)) };
}

export function planApplicationChange({ oldModel: oldGiven = null, newModel: newGiven = null, oldTemplate = null, newTemplate = null, inst, oldAppId, saved, linked = new Set(), links = null, comSettings, charset, t, migrate = true, known = [], now = new Date().toISOString(), calc = null, progress = null, unlinkAll = false }) {
  if ((oldTemplate || newTemplate) && typeof inst !== 'function') throw new Error('planApplicationChange: inst (instantiate bzw. Zwischenspeicher) fehlt bei Vorlagen');
  const { values: oldValues, savedAt: _savedAt, changedAt: _changedAt, ...view } = saved ?? {};
  const oldModel = oldGiven ?? (oldTemplate ? inst(oldTemplate, oldValues ?? {}) : null);
  const base = oldModel ?? { id: oldAppId, params: {}, types: {} };
  const oldFull = oldModel ? fullValues(oldModel, oldValues) : null;
  const tt = t ? { t } : {};
  let newModel = newGiven;
  let m;
  if (newTemplate && !newGiven) {
    if (migrate) { m = transferToTemplate(base, newTemplate, oldValues ?? {}, { ...tt, charset, inst, calc, progress, ...(oldFull && { oldFull }) }); newModel = m.model; }
    else { progress?.({ step: 'plan', done: 1, total: 1 }); newModel = inst(newTemplate, {}); m = resetValues(base, oldValues ?? {}, tt); }
  } else if (migrate) {
    progress?.({ step: 'plan', done: 1, total: 1 });
    const defaults = initialValues(newModel);
    const match = refMatcher(base.params ?? {}, base.id ?? '', newModel.params ?? {}, newModel.id);
    m = transferCalcs(base, newModel, oldValues ?? {}, transferDefaults(base, newModel, oldValues ?? {}, migrateValues(base, newModel, oldValues ?? {}, { ...tt, charset, defaults, match }), { defaults, match, ...(oldFull && { oldFull }) }),
      { defaults, calc, ...tt, ...(oldFull && { oldFull }), match });
  } else { progress?.({ step: 'plan', done: 1, total: 1 }); m = resetValues(base, oldValues ?? {}, tt); }
  const newFull = fullValues(newModel, m.values);
  const transfer = oldModel ? comTransfer(oldModel, oldFull, newModel, newFull) : null;
  const coms = transfer ? droppedComs(oldModel, oldFull, newModel, newFull, { linked, transfer }) : [];
  const next = { ...migrateView(oldAppId, newModel.id, view), valuesSchema: VALUES_SCHEMA, values: m.values, savedAt: now, changedAt: now };
  const src = typeof comSettings === 'function' ? comSettings(oldFull, oldModel) : comSettings;
  const moved = moveComSettings(src ?? {}, { oldAppId, oldModel, oldValues: oldFull, newModel, newValues: newFull, coms, discard: !!unlinkAll, ...(transfer ? { transfer } : {}) });
  return { compat: compatibility(oldModel ?? { id: oldAppId }, newModel, known), migrate: !!migrate, next, mapped: m.mapped, dropped: m.dropped, warnings: m.warnings, coms, ...moved,
    unlinkAll: !!unlinkAll, unlink: unlinkAll ? allLinks(links, { oldAppId, oldModel, oldFull }) : droppedLinks(coms, links, { oldAppId, oldModel }), relink: !unlinkAll && transfer ? relinkedComs(links, transfer) : [], oldModel, newModel, ...(m.passes !== undefined ? { passes: m.passes, stable: m.stable } : {}) };
}

function droppedKey(ref, { oldAppId, oldModel }) {
  const x = oldModel?.coms?.[ref];
  return (x ? comKey(oldAppId, x.oid) : null) ?? comKey(oldAppId, ref)?.replace(/_R-\d+$/, '') ?? ref;
}

export function droppedLinks(coms, links, { oldAppId, oldModel } = {}) {
  const out = [];
  for (const c of coms ?? []) {
    if (!c.linked) continue;
    const key = droppedKey(c.ref, { oldAppId, oldModel });
    const gas = links?.[key];
    if (!Array.isArray(gas) || !gas.length || out.some((u) => u.com === key)) continue;
    out.push({ com: key, number: c.number, text: c.text, fn: c.fn, gas: [...gas] });
  }
  return out;
}

export function allLinks(links, { oldAppId, oldModel = null, oldFull = null } = {}) {
  const out = [];
  const byOid = new Map(Object.values(oldModel?.coms ?? {}).map((x) => [x.oid, x]));
  for (const [key, gas] of Object.entries(links ?? {})) {
    if (!Array.isArray(gas) || !gas.length) continue;
    const c = byOid.get(`${oldAppId}_${key}`);
    out.push({ com: key, number: c?.number ?? null, text: c ? comName(oldModel, oldFull ?? {}, c) ?? '' : '', fn: c ? comFunctionText(oldModel, oldFull ?? {}, c) ?? '' : '', gas: [...gas] });
  }
  return out;
}

export function countLinks(links) {
  return Object.values(links ?? {}).reduce((n, g) => n + (Array.isArray(g) ? g.length : 0), 0);
}

export function unlinkComs(device, keys) {
  const drop = new Set(keys);
  const rest = Object.fromEntries(Object.entries(device.links ?? {}).filter(([k]) => !drop.has(k)));
  if (Object.keys(rest).length) device.links = rest;
  else delete device.links;
}

export function linkedBlock(coms, oldAppId) {
  const linked = coms.filter((c) => c.linked);
  if (!linked.length) return null;
  const label = (c) => (c.number != null ? `${c.number}: ${c.text}` : comKey(oldAppId, c.ref) ?? c.ref);
  return {
    text: linked.length === 1
      ? N_('Applikation nicht gewechselt: ein verknüpftes Kommunikationsobjekt fiele weg ({list}). Bitte zuerst die Verknüpfungen entfernen.')
      : N_('Applikation nicht gewechselt: {n} verknüpfte Kommunikationsobjekte fielen weg ({list}). Bitte zuerst die Verknüpfungen entfernen.'),
    params: { n: linked.length, list: linked.map(label).join(', ') },
  };
}

export function valueText(model, ref, value) {
  const p = model?.params?.[ref];
  const t = p && model.types?.[p.type];
  const e = t?.kind === 'enum' ? t.enums?.find((x) => String(x.v) === String(value)) : null;
  if (t?.kind === 'float' && t.fmt) return floatFormatText(t.fmt, value, '.');
  return e?.text ?? String(value);
}
