import { deviceLabel as label } from './device-label.js';
import { buildGroupObjectTree, groupObjectTreeEl, normalizedTree } from './group-object-tree.js';
import { N_ } from './i18n.js';
import { colorRepair } from './format.js';
import { unpadIds, resolveModelKey } from './id-zeros.js';
import { splitParameterRef } from './knxproj-read.js';
import { sameParamValue, paramType, exportValue } from './knxproj-values.js';
import { withModuleInstance, activeWhenIds, moduleOrder, moduleOrderPrefix, cmpModuleOrder, refInInstances, subInstanceState } from './knxproj-write-helpers.js';
import { localValues, sharedValues, verifyChanged } from './knxproj-write-shared.js';
import { dropInstanceComRefs } from './knxproj-write-links.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

export function pirsOf(ctx, dEl) { return ctx.ensureChild(dEl, 'ParameterInstanceRefs'); }

export function writeAllValues(ctx, dev, dEl, stored) {
  const { warn, puid12, detach, modelOf } = ctx;
  const old = child(dEl, 'ParameterInstanceRefs');
  if (old) detach(old);
  const keys = Object.keys(stored ?? {});
  const m = dev.appId ? modelOf(dev, stored ?? {}) : null;
  if (!keys.length && !m) return !!old;
  const list = [];
  if (!m) {
    warn('modelMissing', N_('Gerät „{device}“: Applikation nicht lesbar – Parameterwerte ohne Prüfung exportiert.'), { device: label(dev) });
    for (const k of keys) list.push([k, stored[k]]);
  } else {
    const cur = sharedValues(ctx, m, stored);
    const done = new Set();
    for (const k of [...keys, ...Object.keys(m.params).filter((r) => !sameParamValue(paramType(m, r), cur[r], m.params[r].value))]) {
      if (!m.params[k] || done.has(k)) continue;
      done.add(k);
      list.push([k, exportValue(paramType(m, k), cur[k])]);
    }
  }
  if (!list.length) return !!old;
  const pirs = pirsOf(ctx, dEl);
  for (const [r, v] of list) pirs.children.push(el('ParameterInstanceRef', puid12({ RefId: withModuleInstance(unpadIds(r)), Value: String(v ?? '') })));
  return true;
}

export function mergeValues(ctx, dev, dEl, stored, base) {
  const { dropDefaultValues, warn, puid12, detach, modelOf } = ctx;
  const m = modelOf(dev, stored);
  const mOld = modelOf(dev, base);
  if (!m || !mOld) { warn('modelMissing', N_('Gerät „{device}“: Applikation nicht lesbar – Parameterwerte unverändert exportiert.'), { device: label(dev) }); return false; }
  const cur = sharedValues(ctx, m, stored);
  const old = localValues(ctx, mOld, base);
  const defOf = (r) => m.params[r]?.value;
  const differs = (r) => !sameParamValue(paramType(m, r), cur[r], Object.hasOwn(mOld.params, r) ? old[r] : defOf(r));
  let list;
  if (ctx.valuesPath !== 'full' && m === mOld) {
    const own = new Set([...Object.keys(cur), ...Object.keys(old)].filter((r) => Object.hasOwn(m.params, r)));
    list = own.size > 1 ? Object.keys(m.params).filter((r) => own.has(r) && differs(r)) : [...own].filter(differs);
  } else list = Object.keys(m.params).filter(differs);
  verifyChanged(ctx, { m, mOld, stored, base, list, cur, old });
  const changed = new Set(list);
  if (!changed.size) return false;
  const pirs = pirsOf(ctx, dEl);
  const written = new Set();
  for (const c of [...pirs.children]) {
    if (c.name !== 'ParameterInstanceRef') continue;
    const s = splitParameterRef(c.attrs.RefId);
    s.ref = resolveModelKey(m.params, s.ref) ?? s.ref;
    if (!changed.has(s.ref)) continue;
    const type = paramType(m, s.ref);
    if (dropDefaultValues && sameParamValue(type, cur[s.ref], defOf(s.ref)) && (dropDefaultValues === true || dropDefaultValues(dEl.attrs.Id, c.attrs.RefId))) { detach(c); written.add(s.ref); continue; }
    if (!sameParamValue(type, c.attrs.Value, cur[s.ref]) || (type?.kind === 'color' && colorRepair(c.attrs.Value))) c.attrs.Value = exportValue(type, cur[s.ref]);
    written.add(s.ref);
  }
  for (const r of changed) {
    if (written.has(r) || sameParamValue(paramType(m, r), cur[r], defOf(r))) continue;
    pirs.children.push(el('ParameterInstanceRef', puid12({ RefId: withModuleInstance(unpadIds(r)), Value: exportValue(paramType(m, r), cur[r]) })));
  }
  if (!pirs.children.length) detach(pirs);
  return true;
}

function activeModules(m, values) {
  if (!Array.isArray(m?.modules)) return null;
  if (!m.modules.some((x) => x.whens)) return m.modules;
  const act = activeWhenIds(m, values());
  return m.modules.filter((x) => (x.whens ?? []).every((w) => act.has(w)));
}
const localId = (m, id) => id.slice(m.id.length + 1);
const subModulesOf = (m) => (Array.isArray(m?.subModules) ? m.subModules : []);
const instanceId = (m, x) => (x.fileId ? unpadIds(localId(m, x.fileId)) : `${unpadIds(localId(m, x.module))}_MI-${x.k}`);
const argRefOf = (m, x, a) => (x.fileId ? unpadIds(a.ref.slice(x.topDef.length + 1)) : unpadIds(localId(m, a.ref)));
function moduleEl(m, x) {
  const ref = unpadIds(localId(m, x.module));
  return el('ModuleInstance', { Id: instanceId(m, x), RefId: ref, RepeatIndex: x.repeatIndex },
    x.args.length ? [el('Arguments', {}, x.args.map((a) => el('Argument', { RefId: argRefOf(m, x, a), Value: a.value })))] : []);
}
function cmpModules(a, b) {
  return cmpModuleOrder(moduleOrder(a.attrs.Id), moduleOrder(b.attrs.Id));
}
function sortModules(list) {
  return list.sort(cmpModules);
}

export function writeGroupObjectTree(ctx, dev, dEl, stored) {
  const { caps, modelOf, insertChild, detach } = ctx;
  if (!caps.groupObjectTree) return false;
  const old = child(dEl, 'GroupObjectTree');
  const m = modelOf(dev, stored);
  if (!m) return false;
  const relId = (id) => withModuleInstance(unpadIds(id.slice(m.id.length + 1)));
  const tree = buildGroupObjectTree(m, sharedValues(ctx, m, stored), relId, { withText: caps.groupObjectTreeText });
  const next = groupObjectTreeEl(tree);
  if (old && next && JSON.stringify(normalizedTree(old)) === JSON.stringify(normalizedTree(next))) return false;
  if (!old && !next) return false;
  if (old) detach(old);
  if (next) insertChild(dEl, next);
  return true;
}

export function writeAllModules(ctx, dev, dEl, stored) {
  const { insertChild, detach, modelOf } = ctx;
  const old = child(dEl, 'ModuleInstances');
  if (old) detach(old);
  const m = dev.appId ? modelOf(dev, stored ?? {}) : null;
  const list = m ? activeModules(m, () => sharedValues(ctx, m, stored)) : null;
  if (!list?.length) return !!old;
  insertChild(dEl, el('ModuleInstances', {}, sortModules([...list, ...subModulesOf(m)].map((x) => moduleEl(m, x)))));
  return true;
}

export function mergeModules(ctx, dev, dEl, stored, base) {
  const { insertChild, detach, modelOf, dropped } = ctx;
  const mNew = modelOf(dev, stored);
  const mOld = modelOf(dev, base);
  if (!mOld || !mNew) return false;
  const known = new Set([...subModulesOf(mOld), ...subModulesOf(mNew)].map((x) => instanceId(mNew, x)));
  const sub = subInstanceState((child(dEl, 'ModuleInstances')?.children ?? []).map((c) => unpadIds(c.attrs.Id)), known);
  const mods = (mm, vals, shared) => { const a = activeModules(mm, () => (shared ? sharedValues(ctx, mm, vals) : localValues(ctx, mm, vals))); return a && (sub.unknown ? a : [...a, ...subModulesOf(mm)]); };
  const before = mods(mOld, base, false);
  const after = mods(mNew, stored, true);
  if (!before || !after) return false;
  const idOf = (x) => instanceId(mNew, x);
  const completeSubs = !sub.unknown && !sub.has && sub.top;
  const was = new Set(before.map((x) => instanceId(mOld, x)));
  const is = new Set(after.map(idOf));
  const add = after.filter((x) => !was.has(idOf(x)) || (completeSubs && x.fileId));
  const drop = new Set([...was].filter((id) => !is.has(id)));
  const refDrop = new Set(drop);
  for (const x of before) if (x.fileId && drop.has(instanceId(mOld, x))) refDrop.add(`~${withModuleInstance(unpadIds(localId(mOld, x.id)))}`);
  let changed = false;
  if (refDrop.size) {
    dropped.set(dev.id, new Set([...(dropped.get(dev.id) ?? []), ...refDrop]));
    if (dropInstanceParamRefs(dEl, refDrop, detach)) changed = true;
    if (dropInstanceComRefs(ctx, dEl, refDrop)) changed = true;
  }
  const rewrite = allocatorArgsToWrite(child(dEl, 'ModuleInstances'), after.filter((x) => was.has(idOf(x))), mNew);
  if (!add.length && !drop.size && !rewrite.length) return changed;
  const mis = child(dEl, 'ModuleInstances') ?? insertChild(dEl, el('ModuleInstances'));
  const have = new Set(mis.children.map((c) => unpadIds(c.attrs.Id)));
  mis.children = mis.children.filter((c) => !(c.name === 'ModuleInstance' && drop.has(unpadIds(c.attrs.Id))));
  for (const [a, value] of rewrite) a.attrs.Value = value;
  for (const x of add) {
    if (have.has(idOf(x))) continue;
    const n = moduleEl(mNew, x);
    const key = moduleOrder(n.attrs.Id);
    let at = -1;
    let last = -1;
    for (let i = 0; i < mis.children.length; i++) {
      const o = moduleOrderPrefix(mis.children[i].attrs.Id);
      if (!o) continue;
      last = i;
      if (at < 0 && cmpModuleOrder(o, key) > 0) at = i;
    }
    if (at < 0) at = last + 1;
    if (at >= mis.children.length) mis.children.push(n); else mis.children.splice(at, 0, n);
  }
  if (!mis.children.length) detach(mis);
  return true;
}

function allocatorArgsToWrite(mis, kept, m) {
  const out = [];
  if (!mis) return out;
  const byId = new Map(mis.children.filter((c) => c.name === 'ModuleInstance').map((c) => [unpadIds(c.attrs.Id), c]));
  for (const x of kept) {
    const inst = byId.get(instanceId(m, x));
    const args = inst ? child(inst, 'Arguments') : null;
    if (!args) continue;
    for (const a of x.args) {
      if (!a.allocator) continue;
      const ref = argRefOf(m, x, a);
      const e = args.children.find((c) => c.name === 'Argument' && unpadIds(c.attrs.RefId) === ref);
      if (e && e.attrs.Value !== a.value) out.push([e, a.value]);
    }
  }
  return out;
}

function dropInstanceParamRefs(dEl, ids, detach) {
  const pirs = child(dEl, 'ParameterInstanceRefs');
  if (!pirs) return false;
  const keep = pirs.children.filter((c) => !(c.name === 'ParameterInstanceRef' && refInInstances(c.attrs.RefId, ids)));
  if (keep.length === pirs.children.length) return false;
  pirs.children = keep;
  if (!keep.length) detach(pirs);
  return true;
}
