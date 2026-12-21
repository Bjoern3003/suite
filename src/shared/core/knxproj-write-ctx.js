import { createInstanceCache } from './instances.js';
import { deviceModelOf } from './knxproj-device-model.js';
import { LINE_ORDER_20, ORDER } from './knxproj-write-maps.js';
import { etsCaps } from './schema-caps.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

export function createWriteContext(env) {
  const { project, B, model, states, schema, ets6Schema, minIds, instDoc, pi, inst, prefix } = env;

  const schemaNo = Number(/\/project\/(\d+)$/.exec(instDoc.attrs.xmlns ?? '')?.[1] ?? ets6Schema);
  const fileSchema = schema ? Number(schema) : schemaNo;
  const connectorStyle = fileSchema <= 14;
  const caps = etsCaps(fileSchema);
  const ets5 = caps.ets5;
  const schemaLabel = caps.ets5 ? `${caps.schema} (ETS5)` : String(caps.schema);

  const byId = new Map();
  const parent = new Map();
  const maxId = {};
  let puid = Number(pi.attrs.LastUsedPuid) || 0;
  const usedPuids = new Set();
  const idRe = new RegExp(`^${prefix}_([A-Za-z]+)-(\\d+)$`);
  const index = (e, p) => {
    parent.set(e, p);
    const id = e.attrs.Id;
    if (id) {
      byId.set(id, e);
      const m = idRe.exec(id);
      if (m) maxId[m[1]] = Math.max(maxId[m[1]] ?? 0, Number(m[2]));
    }
    if (e.attrs.Puid && Number(e.attrs.Puid) > puid) puid = Number(e.attrs.Puid);
    if (e.attrs.Puid) usedPuids.add(Number(e.attrs.Puid));
    for (const c of e.children) index(c, e);
  };
  index(inst, null);
  const idsAtStart = new Set(byId.keys());
  const countPathIds = (path) => {
    for (const seg of String(path ?? '').split('/')) { const m = idRe.exec(seg); if (m) maxId[m[1]] = Math.max(maxId[m[1]] ?? 0, Number(m[2])); }
  };
  for (const t of child(pi, 'ToDoItems')?.children ?? []) countPathIds(t.attrs.ObjectPath);
  for (const t of project.todos ?? []) countPathIds(t?.objectPath);
  for (const [k, n] of Object.entries(minIds ?? {})) maxId[k] = Math.max(maxId[k] ?? 0, Number(n) || 0);
  const startPuid = puid;
  const issued = new Set();
  const newId = (kind) => { maxId[kind] = (maxId[kind] ?? 0) + 1; const id = `${prefix}_${kind}-${maxId[kind]}`; issued.add(id); return id; };
  const reuseId = (kind, wanted) => {
    const m = typeof wanted === 'string' ? idRe.exec(wanted) : null;
    if (!m || m[1] !== kind || byId.has(wanted) || issued.has(wanted)) return newId(kind);
    issued.add(wanted);
    maxId[kind] = Math.max(maxId[kind] ?? 0, Number(m[2]));
    return wanted;
  };
  const newPuid = () => { usedPuids.add(puid + 1); return String(++puid); };
  const puidFor = (n, id) => {
    const w = Number(n?.ets?.puid);
    if (!(Number.isInteger(w) && w > 0) || n?.ets?.id !== id || usedPuids.has(w)) return newPuid();
    usedPuids.add(w);
    return String(w);
  };
  const puid12 = (attrs) => (fileSchema === 12 ? { ...attrs, Puid: newPuid() } : attrs);
  const rel = (id) => (id.startsWith(`${prefix}_`) ? id.slice(prefix.length + 1) : id);
  const full = (id) => (/^P-/.test(id) ? id : `${prefix}_${id}`);
  const existing = (etsId, name) => { const e = etsId ? byId.get(etsId) : null; return e && e.name === name ? e : null; };

  function insertChild(p, c, at = null) {
    const list = p.children;
    let i = at;
    if (i === null) {
      const order = ets5 && p.name === 'Line' ? LINE_ORDER_20 : ORDER[p.name];
      const rank = order ? order.indexOf(c.name) : -1;
      i = list.length;
      if (rank >= 0) {
        let last = -1;
        list.forEach((x, k) => { const r = order.indexOf(x.name); if (r >= 0 && r <= rank) last = k; });
        const firstLater = list.findIndex((x) => order.indexOf(x.name) > rank);
        i = last >= 0 ? last + 1 : firstLater >= 0 ? firstLater : list.length;
      }
    }
    list.splice(i, 0, c);
    parent.set(c, p);
    return c;
  }
  const detach = (c) => { const p = parent.get(c); if (p) { const i = p.children.indexOf(c); if (i >= 0) p.children.splice(i, 1); } parent.set(c, null); };
  const ensureChild = (p, name) => child(p, name) ?? insertChild(p, el(name));
  const setAttr = (e, k, v) => { if (v === undefined || v === null || v === '') delete e.attrs[k]; else e.attrs[k] = String(v); };
  const setReq = (e, k, v) => { e.attrs[k] = String(v ?? ''); };

  const used = new Set();
  function arrange(p, kind, wanted, { keepOrder = false } = {}) {
    const here = new Set(p.children);
    const wantedSet = new Set(wanted);
    for (const w of wanted) if (!here.has(w)) detach(w);
    const queue = keepOrder ? p.children.filter((c) => wantedSet.has(c)) : wanted.filter((w) => here.has(w));
    const rest = wanted.filter((w) => !here.has(w));
    const out = [];
    for (const c of p.children) {
      if (c.name !== kind) { out.push(c); continue; }
      if (wantedSet.has(c)) { out.push(queue.shift()); continue; }
      if (B.mapped.has(c.attrs.Id) && !used.has(c)) { removed.add(c); parent.set(c, null); continue; }
      out.push(c);
    }
    p.children = out;
    const pos = new Map();
    wanted.forEach((w, i) => { if (!pos.has(w)) pos.set(w, i); });
    const nextHere = [];
    if (keepOrder && rest.length) { let nx; for (let i = wanted.length - 1; i >= 0; i--) { nextHere[i] = nx; if (here.has(wanted[i])) nx = wanted[i]; } }
    for (const w of rest) {
      const next = keepOrder ? nextHere[pos.get(w)] : undefined;
      if (next) insertChild(p, w, p.children.indexOf(next)); else insertChild(p, w);
    }
    if (!keepOrder && rest.length) {
      const slots = [];
      p.children.forEach((c, i) => { if (wantedSet.has(c)) slots.push(i); });
      const inOrder = wanted.filter((w, i) => wantedSet.has(w) && pos.get(w) === i);
      if (slots.length === inOrder.length) inOrder.forEach((w, k) => { p.children[slots[k]] = w; });
    }
  }
  const removed = new Set();
  function sweepRemoved(root, names) {
    const rec = (p) => {
      p.children = p.children.filter((c) => {
        if (names.includes(c.name) && B.mapped.has(c.attrs.Id) && !used.has(c)) { removed.add(c); return false; }
        return true;
      });
      for (const c of p.children) rec(c);
    };
    rec(root);
  }

  const secureSkipped = new Set();
  const skipSecure = (dEl) => {
    if (caps.secure) return false;
    secureSkipped.add(dEl);
    return true;
  };

  const gaElId = new Map();
  const lineEls = new Map();
  const lineIds = new Map();
  const segEls = new Map();
  const segDrops = [];
  const deletedDevIds = new Set();
  const devEls = new Map();
  const counts = { devices: 0, newDevices: 0, changedDevices: 0, skippedDevices: 0 };
  let lastModel = null;
  const templateOf = (dev) => {
    const k = `${dev.pid}/${dev.appId}`;
    if (lastModel?.k !== k) lastModel = { k, m: dev.appId ? model(dev) ?? null : null };
    return lastModel.m;
  };
  const instCache = env.instanceCache ?? createInstanceCache({ max: 4 });
  const modelOf = (dev, values) => {
    const t = templateOf(dev);
    if (!t?.template) return t;
    if (values) return instCache.get(t, values);
    if (states?.has(dev.id)) return instCache.get(t, states.get(dev.id));
    const etsDev = dev.ets?.id !== undefined ? B.etsDevices?.get(dev.ets.id) : null;
    return etsDev && (etsDev.appId ?? dev.appId) === dev.appId ? fileModelOf(dev, etsDev) : instCache.get(t, {});
  };
  const fileModelOf = (dev, etsDev) => {
    const t = templateOf(dev);
    return t?.template ? deviceModelOf(t, etsDev, instCache) : t;
  };
  const dropped = new Map();
  const visibleOf = new WeakMap();
  const valuesOf = new Map();
  const noValuesOf = new WeakMap();
  const noValues = (dev) => { let o = noValuesOf.get(dev); if (!o) noValuesOf.set(dev, (o = {})); return o; };
  const firstRefOf = new WeakMap();
  const createdComs = new WeakSet();

  return {
    ...env,
    schemaNo, fileSchema, connectorStyle, caps, ets5, schemaLabel, byId, parent, maxId, idsAtStart, usedPuids, issued, newId, reuseId, newPuid, puidFor, puid12, rel, full, existing, insertChild, detach, ensureChild, setAttr, setReq, arrange, used, removed, sweepRemoved, skipSecure, secureSkipped, gaElId, devEls, lineEls, lineIds, segEls, segDrops, deletedDevIds, counts, modelOf, fileModelOf, templateOf, dropped, visibleOf, valuesOf, noValues, firstRefOf, createdComs, startPuid, puidNow: () => puid,
  };
}
