import { setAll } from '../core/multi-page.js';
import { setValue } from '../core/logic.js';
import { calcSnapshot } from '../core/calc/plan.js';
import { runCalculations, validationsOf, validateChange, CalcRejected } from '../platform/sandbox.js';
import { activeParamRefs, dynamicParamRefs } from '../core/active-refs.js';
import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';
import { holdCalc } from '../device/calc-hold.js';

export const EXT_ERR = { INVALID: 'invalid', INACTIVE: 'inactive', BUSY: 'busy', INTERNAL: 'internal' };

const err = (code, text) => Object.assign(new Error(text), { code });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_PARAMS = 200;
const MAX_LIST = 1000;
const MAX_CHANGED = 200;
const THROTTLE_MS = 200;
const MODEL_WAIT_MS = 10000;
const MODULE_RE = /^[A-Za-z0-9_-]{1,80}$/;

const indexes = new WeakMap();
function refsOfName(model, name) {
  let ix = indexes.get(model);
  if (!ix) {
    ix = new Map();
    for (const p of Object.values(model.params ?? {})) if (typeof p?.name === 'string') { if (!ix.has(p.name)) ix.set(p.name, []); ix.get(p.name).push(p.id); }
    indexes.set(model, ix);
  }
  return ix.get(name) ?? [];
}

const inModule = (ref, module) => ref.includes(`_${module}_`) || ref.endsWith(`_${module}`);

function matcherOf(pattern) {
  if (typeof pattern !== 'string' || !pattern || pattern.length > 200) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
  if (!pattern.includes('*')) return (n) => n.startsWith(pattern);
  const parts = pattern.split('*');
  if (parts.length === 2) { const [a, b] = parts; return (n) => n.length >= a.length + b.length && n.startsWith(a) && n.endsWith(b); }
  const re = new RegExp(`^${parts.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return (n) => re.test(n);
}

const paramLists = new WeakMap();
function paramListOf(model) {
  let l = paramLists.get(model);
  if (!l) { l = Object.values(model.params ?? {}); paramLists.set(model, l); }
  return l;
}

const typeInfo = (model, p) => {
  const ty = model.types?.[p.type] ?? {};
  const out = { kind: ty.kind ?? 'unknown' };
  if (Array.isArray(ty.enums)) out.enum = ty.enums.map((e) => ({ value: String(e.v), text: e.text ?? '' }));
  if (Number.isFinite(ty.min)) out.min = ty.min;
  if (Number.isFinite(ty.max)) out.max = ty.max;
  if (Number.isFinite(ty.size)) out.size = ty.size;
  return out;
};

export function createExtensionParams({ ctx, st, extName = '', group = () => null, ownBusy = () => false, hidden = () => false, throttleMs = THROTTLE_MS }) {
  let seq = 0;
  let dirtySave = false;
  const loaded = async () => {
    for (let waited = 0; !st.model && waited < MODEL_WAIT_MS; waited += 100) await new Promise((r) => setTimeout(r, 100));
    if (!st.model) throw err(EXT_ERR.INTERNAL, t('Das Gerät ist nicht geladen.'));
    return st;
  };
  const settled = async (s) => { if (ctx.hasPending?.(s)) await ctx.commitPending(s); };
  const valueOf = (s, ref) => s.values?.[ref] ?? s.model.params[ref].value ?? '';
  const activeOf = (s) => (s.model.dynamic ? activeParamRefs(s.model, s.values ?? {}) : null);
  const isActive = (active, ref) => !active || active.has(ref);
  const moduleOf = (o) => {
    if (o?.module === undefined) return undefined;
    if (typeof o.module !== 'string' || !MODULE_RE.test(o.module)) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
    return o.module;
  };

  function byName(s, active, name, module) {
    let refs = refsOfName(s.model, name);
    if (!refs.length) throw err(EXT_ERR.INVALID, t('Parameter „{name}“ gibt es nicht.', { name: String(name).slice(0, 80) }));
    if (module) refs = refs.filter((r) => inModule(r, module));
    if (!active) return refs.length ? { ref: refs[0] } : { inactive: true };
    const shownSet = dynamicParamRefs(s.model);
    let act = refs.filter((r) => active.has(r));
    if (!act.length) act = refs.filter((r) => !shownSet.has(r));
    if (act.length > 1) throw err(EXT_ERR.INVALID, t('Parameter „{name}“ ist mehrdeutig (mehrere aktive Refs); die Modulinstanz angeben.', { name: String(name).slice(0, 80) }));
    return act.length ? { ref: act[0] } : { inactive: true };
  }
  const byRef = (s, active, ref) => {
    if (typeof ref !== 'string' || !s.model.params?.[ref]) throw err(EXT_ERR.INVALID, t('Parameter „{name}“ gibt es nicht.', { name: String(ref).slice(0, 80) }));
    if (active && !active.has(ref) && dynamicParamRefs(s.model).has(ref)) return { inactive: true };
    return { ref };
  };

  const subs = new Set();
  let base = null;
  let timer = null;
  const snapshot = (s) => {
    const active = activeOf(s);
    const names = new Set();
    const values = new Map();
    for (const r of active ?? Object.keys(s.model.params ?? {})) {
      const p = s.model.params[r];
      if (!p) continue;
      names.add(p.name);
      values.set(r, valueOf(s, r));
    }
    return { names, values };
  };
  const remember = async () => { if (!base) base = snapshot(await loaded()); };
  async function compare() {
    timer = null;
    if (!base || !subs.size) return;
    if (hidden()) return;
    let s;
    try { s = await loaded(); } catch { return; }
    const now = snapshot(s);
    const activated = [...now.names].filter((n) => !base.names.has(n)).sort();
    const deactivated = [...base.names].filter((n) => !now.names.has(n)).sort();
    const changed = [];
    for (const [ref, v] of now.values) if (base.values.has(ref) && base.values.get(ref) !== v && changed.length < MAX_CHANGED) changed.push({ name: s.model.params[ref].name, ref, value: v });
    base = now;
    if (!activated.length && !deactivated.length && !changed.length) return;
    for (const fn of [...subs]) { try { fn({ activated, deactivated, changed }); } catch (e) { console.error(e); } }
  }
  function notify() {
    if (!base || !subs.size || timer || !st.model) return;
    if (hidden()) return;
    timer = setTimeout(() => { compare().catch((e) => console.error(e)); }, throttleMs);
  }
  function onChange(fn) {
    subs.add(fn);
    return () => { subs.delete(fn); if (!subs.size && timer) { clearTimeout(timer); timer = null; } };
  }

  const one = (s, active, e, module) => {
    const r = e.ref !== undefined ? byRef(s, active, e.ref) : byName(s, active, e.name, module);
    return r.inactive ? { active: false } : valueOf(s, r.ref);
  };

  async function get(arg, opts = {}) {
    const s = await loaded();
    await remember();
    const p = typeof arg === 'string' ? { name: arg } : isObj(arg) ? arg : {};
    const module = moduleOf(opts);
    const active = activeOf(s);
    const many = Array.isArray(p.names) ? p.names.map((name) => ({ name })) : Array.isArray(p.refs) ? p.refs.map((ref) => ({ ref })) : null;
    if (many) {
      if (many.length > MAX_PARAMS) throw err(EXT_ERR.INVALID, t('Zu viele Parameter in einem Aufruf.'));
      return Object.fromEntries(many.map((e) => [e.name ?? e.ref, one(s, active, e, module)]));
    }
    if (p.name === undefined && p.ref === undefined) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
    return one(s, active, p, module);
  }

  async function list(p = {}) {
    const s = await loaded();
    await remember();
    const module = moduleOf(p);
    let names = null;
    if (p.names !== undefined) {
      if (!Array.isArray(p.names) || p.names.length > MAX_PARAMS || !p.names.every((n) => typeof n === 'string')) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
      names = new Set(p.names);
    }
    const match = p.pattern !== undefined ? matcherOf(p.pattern) : null;
    const active = activeOf(s);
    const out = [];
    for (const p2 of paramListOf(s.model)) {
      const n = p2?.name;
      if (typeof n !== 'string' || (names && !names.has(n)) || (match && !match(n)) || (module && !inModule(p2.id, module))) continue;
      const hidden = !!active && !dynamicParamRefs(s.model).has(p2.id);
      const act = isActive(active, p2.id) || hidden;
      if (p.activeOnly === true && !act) continue;
      out.push({ name: n, ref: p2.id, active: act, ...(hidden && { hidden: true }), value: valueOf(s, p2.id), type: typeInfo(s.model, p2), text: p2.text ?? '' });
      if (out.length >= MAX_LIST) break;
    }
    return out;
  }

  function pairsOf(values) {
    if (!isObj(values)) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
    if (isObj(values.refs)) return Object.entries(values.refs).map(([ref, value]) => ({ ref, value }));
    return Object.entries(values).map(([name, value]) => ({ name, value }));
  }

  async function set(values, opts = {}) {
    const s = await loaded();
    await settled(s);
    if (!s.busy || !ownBusy()) return setUnlocked(values, opts);
    const was = s.busy;
    s.busy = null;
    try { return await setUnlocked(values, opts); } finally { if (!s.busy) s.busy = ctx.programOps?.busy?.(s.prj, s.dev) ?? was; }
  }

  async function setUnlocked(values, opts = {}) {
    const s = await loaded();
    await remember();
    if (s.busy) throw err(EXT_ERR.BUSY, t('Am Gerät läuft ein Programmierauftrag.'));
    if (s.readonly) throw err(EXT_ERR.INVALID, t('Das Projekt ist schreibgeschützt.'));
    const pairs = pairsOf(values);
    if (!pairs.length || pairs.length > MAX_PARAMS) throw err(EXT_ERR.INVALID, t('Ungültige Angabe.'));
    const { model } = s;
    const module = moduleOf(opts);
    const active = activeOf(s);
    const changes = pairs.map((e) => {
      if (typeof e.value !== 'string' && typeof e.value !== 'number' && typeof e.value !== 'boolean') throw err(EXT_ERR.INVALID, t('Ungültiger Wert für „{name}“.', { name: String(e.name ?? e.ref).slice(0, 80) }));
      const r = e.ref !== undefined ? byRef(s, active, e.ref) : byName(s, active, e.name, module);
      if (r.inactive) throw err(EXT_ERR.INACTIVE, t('Parameter „{name}“ ist gerade nicht aktiv (nicht sichtbar) und wird nicht geändert.', { name: String(e.name ?? e.ref).slice(0, 80) }));
      return { ref: r.ref, value: String(typeof e.value === 'boolean' ? Number(e.value) : e.value) };
    });
    const refs = changes.map((c) => c.ref);
    for (const c of changes) {
      if (!validationsOf(model, c.ref).length) continue;
      const res = await validateChange(model, s.values, c.ref, c.value);
      if (!res.ok) throw err(EXT_ERR.INVALID, res.message || t('Der Wert ist ungültig.'));
    }
    const before = model.calcs?.length ? calcSnapshot(model, s.values) : null;
    const grp = group();
    const label = grp ? grp.label : typeof opts.label === 'string' && opts.label ? { key: opts.label } : { key: N_('Erweiterung „{name}“: {n} Parameter geändert'), params: { name: t(extName), n: refs.length } };
    const h = ctx.deviceUndo?.begin(s, { label, mergeKey: grp ? grp.mergeKey : `ext:${++seq}:${refs.join(' ')}`, jump: { ref: refs[0] }, refs, ...(grp && { keep: true }) });
    let calc = null;
    const calcDone = holdCalc(s);
    try {
      for (const c of changes) setAll(model, s.values, [c.ref], c.value);
      ctx.syncModel?.(s);
      if (model.calcs?.length) {
        calc = runCalculations(model, s.values, new Set(refs.filter((r) => model.params[r])), (r, nv) => { h?.touch([r]); setValue(model, s.values, r, nv); }, { before });
        await calc.catch((e) => { if (!(e instanceof CalcRejected)) throw e; });
      }
    } finally { calcDone(); h?.end(calc && model.calcs?.length ? calc : null); }
    ctx.repaintDevice?.(s);
    ctx.onDeviceValuesChanged?.(s);
    if (grp) { dirtySave = true; ctx.scheduleSave?.(s); } else await save(s);
    notify();
    return { ok: true, changed: refs.length };
  }

  async function save(s) {
    if (ctx.saveState) { if ((await ctx.saveState(s)) === false) throw err(EXT_ERR.INTERNAL, t('Die Werte konnten nicht gespeichert werden und wurden zurückgenommen.')); } else ctx.scheduleSave?.(s);
  }

  async function flush() {
    if (!dirtySave) return;
    dirtySave = false;
    await save(st);
    notify();
  }

  return { get, set, list, onChange, notify, flush };
}
