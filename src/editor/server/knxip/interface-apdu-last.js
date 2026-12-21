import fs from 'node:fs';
import { writeFileAtomicDurable } from '../../../shared/server/durable-write.js';
import { normalizeApdu } from '../../../shared/core/apdu.js';

export const MAX_ENTRIES = 128;
export const MAX_BYTES = 64 * 1024;
const VIA = new Set(['feature', 'mgmt']);

export function interfaceIds(endpoint) {
  if (!endpoint || endpoint.cloud || !endpoint.key) return null;
  const serial = endpoint.serial ? String(endpoint.serial).toLowerCase().slice(0, 64) : null;
  return { sn: serial ? `sn:${serial}` : null, ep: `ep:${endpoint.key}`, serial };
}

export function createInterfaceLast({ file = null, now = () => Date.now(), fsImpl = fs, write = writeFileAtomicDurable, rename = null } = {}) {
  let entries = null;

  function load() {
    if (entries) return entries;
    entries = new Map();
    if (!file) return entries;
    try {
      if (fsImpl.statSync(file).size > MAX_BYTES) return entries;
      const j = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
      if (j?.format !== 1 || !j.entries || typeof j.entries !== 'object') return entries;
      for (const [k, v] of Object.entries(j.entries)) {
        const apdu = normalizeApdu(v?.apdu);
        if (/^(sn|ep):.+/.test(k) && apdu !== null && VIA.has(v?.via)) entries.set(k, { apdu, via: v.via, at: Number.isFinite(v.at) ? v.at : 0, ...(typeof v.serial === 'string' && v.serial && k.startsWith('ep:') && { serial: v.serial.slice(0, 64) }) });
        if (entries.size >= MAX_ENTRIES) break;
      }
    } catch { }
    return entries;
  }

  function save() {
    if (!file) return;
    try {
      const list = [...load()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ENTRIES);
      write(file, `${JSON.stringify({ format: 1, entries: Object.fromEntries(list) })}\n`, { fsImpl, ...(rename && { rename }) });
    } catch { }
  }

  const epValid = (e, ids) => !!e && !(e.serial && ids.serial && e.serial !== ids.serial);

  return {
    get(ids) {
      if (!ids) return null;
      const m = load();
      const sn = ids.sn ? m.get(ids.sn) : null;
      const e = sn ?? (epValid(m.get(ids.ep), ids) ? m.get(ids.ep) : null);
      return e ? { apdu: e.apdu, via: e.via } : null;
    },
    set(ids, { apdu, via }) {
      const n = normalizeApdu(apdu);
      if (!ids || n === null || !VIA.has(via)) return;
      const m = load();
      const at = now();
      const old = ids.sn ? m.get(ids.sn) : null;
      const oldEp = m.get(ids.ep);
      const same = (x) => x && x.apdu === n && x.via === via;
      const changed = (ids.sn && !same(old)) || !same(oldEp) || (oldEp?.serial ?? null) !== ids.serial;
      if (ids.sn) m.set(ids.sn, { apdu: n, via, at });
      m.set(ids.ep, { apdu: n, via, at, ...(ids.serial && { serial: ids.serial }) });
      if (changed) {
        while (m.size > MAX_ENTRIES) { const oldest = [...m].sort((x, y) => x[1].at - y[1].at)[0][0]; m.delete(oldest); }
        save();
      }
    },
    forget(ids) {
      if (!ids) return;
      const m = load();
      let changed = ids.sn ? m.delete(ids.sn) : false;
      if (epValid(m.get(ids.ep), ids)) changed = m.delete(ids.ep) || changed;
      if (changed) save();
    },
  };
}
