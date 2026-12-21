import { SAL, isSecureTpdu, parseScf, sealData, openData } from '../bridge/server-secure.mjs';
import { allowedByPolicy } from './secure/security-object.mjs';

const RULE = 1;
const BLOCK = 0;
const ZONE_ENTRY = 20;
const ENTRY = 19;
const SEC_PRIM = 0x80;
const SEC_SEC = 0x40;
const hex = (b) => Array.from(b, (x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const unhex = (t) => Uint8Array.from({ length: t.length >> 1 }, (_, i) => parseInt(t.slice(i * 2, i * 2 + 2), 16));

export function withTpdu(cemi, tpdu, src = null) {
  const o = 2 + cemi[1];
  const out = new Uint8Array(o + 8 + tpdu.length - 1);
  out.set(cemi.subarray(0, o + 6));
  out[o] = tpdu.length - 1 > 15 ? out[o] & 0x7f : out[o] | 0x80;
  if (src !== null) { out[o + 2] = src >> 8; out[o + 3] = src & 0xff; }
  out[o + 6] = tpdu.length - 1;
  out.set(tpdu, o + 7);
  return out;
}

const WHITE_LIST_MS = 60000;
const WHITE_LIST_MAX = 8;
const WHITE_RANGES_MAX = 32;
const RC = { ok: 0x00, invalid: 0xf2, impossible: 0xf3, voidData: 0xf8 };

export function createSecurityProxy({ sec, getIa, routerObjects, primaryLoaded, maxEntries = 32, touch = () => {}, now = () => Date.now(), sideOpen = () => false }) {
  const fresh = () => ({ ptp: [RULE, RULE], bc: [RULE, RULE], table: [], zones: [] });
  let st = fresh();
  let white = new Map();
  const whiteLive = () => { const t = now(); for (const [u, l] of white) if (l.until <= t) white.delete(u); return white; };
  const inRange = (l, ia) => l.ranges.some(([s, c]) => ia >= s && ia < s + c);
  const freshTemp = () => [{ bc: 0, sbc: 0, until: 0 }, { bc: 0, sbc: 0, until: 0 }];
  let temp = freshTemp();
  const tempOn = (occ, sbc) => { const t = temp[occ]; if (t.until <= now()) { t.bc = 0; t.sbc = 0; } return !!(sbc ? t.sbc : t.bc); };
  const whiteAllows = (src, dst) => { const w = whiteLive(); return (w.has(src) && inRange(w.get(src), dst)) || (w.has(dst) && inRange(w.get(dst), src)); };
  const occOf = (objIndex) => routerObjects().indexOf(objIndex);
  const sideOcc = (side) => (side === 'main' ? 0 : 1);
  const other = (side) => (side === 'main' ? 'sub' : 'main');

  function byteProp(pid, key, occ) {
    const spec = { pid, kind: 'proxy', pdt: 'BITSET8', read: 3, write: 2 };
    return { spec, pid, size: 1, max: 1, count: () => 1, get: () => Uint8Array.of(st[key][occ]), set: (b) => { st[key][occ] = b[0] & 0x03; touch(); return true; }, control: null };
  }
  function tableProp() {
    const spec = { pid: 81, kind: 'proxy', pdt: 'GENERIC_19', read: 3, write: 2 };
    return {
      spec, pid: 81, size: ENTRY, max: maxEntries, count: () => st.table.length,
      get: () => { const out = new Uint8Array(st.table.length * ENTRY); st.table.forEach((e, i) => out.set(e, i * ENTRY)); return out; },
      set: (b, start) => {
        const n = b.length / ENTRY;
        if (start - 1 + n > maxEntries) return false;
        while (st.table.length < start - 1) st.table.push(new Uint8Array(ENTRY));
        for (let i = 0; i < n; i++) st.table[start - 1 + i] = Uint8Array.from(b.subarray(i * ENTRY, (i + 1) * ENTRY));
        touch();
        return true;
      },
      setLength: (n) => { if (n > maxEntries) return false; st.table.length = Math.min(st.table.length, n); while (st.table.length < n) st.table.push(new Uint8Array(ENTRY)); touch(); return true; },
      control: null,
    };
  }
  let lteObj = null;
  function zoneProp() {
    const spec = { pid: 53, kind: 'proxy', pdt: 'GENERIC_20', read: 3, write: 2 };
    return {
      spec, pid: 53, size: ZONE_ENTRY, max: maxEntries, count: () => st.zones.length,
      get: () => { const out = new Uint8Array(st.zones.length * ZONE_ENTRY); st.zones.forEach((e, i) => out.set(e, i * ZONE_ENTRY)); return out; },
      set: (b, start) => {
        const n = b.length / ZONE_ENTRY;
        if (start - 1 + n > maxEntries) return false;
        while (st.zones.length < start - 1) st.zones.push(new Uint8Array(ZONE_ENTRY));
        for (let i = 0; i < n; i++) st.zones[start - 1 + i] = Uint8Array.from(b.subarray(i * ZONE_ENTRY, (i + 1) * ZONE_ENTRY));
        touch();
        return true;
      },
      setLength: (n) => { if (n > maxEntries) return false; st.zones.length = Math.min(st.zones.length, n); while (st.zones.length < n) st.zones.push(new Uint8Array(ZONE_ENTRY)); touch(); return true; },
      control: null,
    };
  }
  function addLteProps(objects) {
    const o = objects.find((x) => x?.type === 7);
    if (!o) return;
    lteObj = o.index;
    o.props.set(53, zoneProp());
  }
  function addProps(objects) {
    const [prim, secd] = routerObjects();
    for (const [occ, index] of [[0, prim], [1, secd]]) {
      const o = objects[index];
      if (!o) continue;
      o.props.set(80, byteProp(80, 'ptp', occ));
      o.props.set(82, byteProp(82, 'bc', occ));
      if (occ === 0) o.props.set(81, tableProp());
      o.props.set(84, { spec: { pid: 84, kind: 'proxy', pdt: 'FUNCTION', read: 3, write: 2 }, pid: 84, size: 1, max: 1, count: () => 0, get: () => new Uint8Array(0), control: null, fn: true });
      if (occ === 0) o.props.set(83, { spec: { pid: 83, kind: 'proxy', pdt: 'FUNCTION', read: 2, write: 2 }, pid: 83, size: 1, max: 1, count: () => 0, get: () => new Uint8Array(0), control: null, fn: true });
    }
  }
  function access(objIndex, pid, _write, client, conf) {
    if (pid === 53 && objIndex === lteObj) return sec.securityMode && allowedByPolicy('0CC', { securityMode: sec.securityMode, client, conf });
    if (occOf(objIndex) < 0 || (pid !== 80 && pid !== 81 && pid !== 82 && pid !== 83 && pid !== 84)) return null;
    const ctx = { securityMode: sec.securityMode, client, conf };
    if (pid === 81) return sec.securityMode && allowedByPolicy('0CC', ctx);
    return allowedByPolicy('0CC', ctx);
  }

  function whiteFunction(command, data) {
    const svc = data.length > 1 ? data[1] : 0;
    const fail = (rc) => [rc, svc];
    if (data.length < 2) return fail(RC.voidData);
    const u16 = (i) => (data[i] << 8) | data[i + 1];
    if (!command) {
      if (svc !== 0) return fail(RC.invalid);
      if (data.length !== 8) return fail(RC.voidData);
      const l = whiteLive().get(u16(2));
      const start = u16(4);
      const count = u16(6);
      const ok = !!l && (count === 0 || (start + count <= 0x10000 && Array.from({ length: count }, (_, i) => start + i).every((ia) => inRange(l, ia))));
      return [RC.ok, 0, ok ? 1 : 0];
    }
    if (svc === 0) {
      if (data.length !== 8) return fail(RC.voidData);
      const user = u16(2);
      const start = u16(4);
      const count = u16(6);
      const ia = getIa();
      if (user === ia || (count > 0 && (start + count > 0x10000 || (ia >= start && ia < start + count)))) return fail(RC.voidData);
      const w = whiteLive();
      if (count === 0) return [RC.ok, 0];
      if (!w.has(user) && w.size >= WHITE_LIST_MAX) return fail(RC.impossible);
      const l = w.get(user) ?? { until: 0, ranges: [] };
      const same = l.ranges.some(([s0, c0]) => s0 === start && c0 === count);
      if (!same && l.ranges.length >= WHITE_RANGES_MAX) return fail(RC.impossible);
      if (!same) l.ranges.push([start, count]);
      l.until = now() + WHITE_LIST_MS;
      w.set(user, l);
      return [RC.ok, 0];
    }
    if (svc === 1 || svc === 2) {
      if (data.length !== 4) return fail(RC.voidData);
      const user = u16(2);
      if (svc === 1) { white.delete(user); return [RC.ok, 1]; }
      const l = whiteLive().get(user);
      if (!l) return fail(RC.voidData);
      l.until = now() + WHITE_LIST_MS;
      return [RC.ok, 2];
    }
    return fail(RC.invalid);
  }

  function bcTempFunction(occ, command, data) {
    const svc = data.length > 1 ? data[1] : 0;
    if (data.length < 2) return [RC.voidData, 0];
    if (svc > 1) return [RC.invalid, svc];
    if (svc === 1 && !sideOpen(occ)) return [RC.invalid, svc];
    const key = svc === 0 ? 'bc' : 'sbc';
    if (!command) return data.length === 2 ? [RC.ok, svc, tempOn(occ, svc === 1) ? 1 : 0] : [RC.voidData, svc];
    if (data.length !== 3 || data[2] > 1) return [RC.voidData, svc];
    tempOn(occ, false);
    const t = temp[occ];
    t[key] = data[2];
    t.until = now() + WHITE_LIST_MS;
    return [RC.ok, svc];
  }

  const entryOf = (ga) => (primaryLoaded() ? st.table.find((e) => ((e[0] << 8) | e[1]) === ga) ?? null : null);
  const unicastBlocked = (f, from) => st.ptp[sideOcc(other(from))] === BLOCK && !whiteAllows(f.src, f.dst);
  const broadcastBlocked = (f, from) => { const occ = sideOcc(other(from)); return st.bc[occ] === BLOCK && !tempOn(occ, !!f.sbc && sideOpen(occ)); };

  function group({ cemi, f, from }) {
    const tpdu = Uint8Array.from([f.tpci, ...f.apdu]);
    const secured = isSecureTpdu(tpdu);
    if (secured && tpdu.length >= 3 && parseScf(tpdu[2]).service !== SAL.DATA) return { block: true, reason: 'sync-on-group' };
    const e = entryOf(f.dst);
    if (!e) return null;
    const flags = e[18];
    const secRx = !!(flags & (from === 'main' ? SEC_PRIM : SEC_SEC));
    const secTx = !!(flags & (from === 'main' ? SEC_SEC : SEC_PRIM));
    if (secRx === secTx) return { block: true, reason: 'same-setting' };
    const key = e.subarray(2, 18);
    const auth = !!(flags & 0x01);
    const conf = !!(flags & 0x02);
    const o = 2 + cemi[1];
    const eff = cemi[o + 1] & 0x0f;
    if (!secured) {
      if (secRx) return { block: true, reason: 'plain-on-secure-side' };
      if (!auth || sec.seqExhausted) return { block: true, reason: 'cannot-secure' };
      const ia = getIa();
      const out = sealData({ key, seq: sec.seqSend, src: ia, dst: f.dst, group: true, eff, tool: false, conf, sbc: false, plainTpdu: tpdu });
      sec.advanceSeq();
      return { cemi: withTpdu(cemi, out, ia) };
    }
    if (!secRx) return { block: true, reason: 'secure-on-plain-side' };
    const scf = parseScf(tpdu[2]);
    if (!auth || scf.conf !== conf || scf.tool) return { block: true, reason: 'flags' };
    const known = sec.iaEntry(f.src);
    if (!known) return { block: true, reason: 'unknown-sender' };
    const r = openData({ key, src: f.src, dst: f.dst, group: true, eff, tpdu });
    if (!r.ok || r.seq <= known.lastValid || !r.padOk) return { block: true, reason: r.ok ? 'seq' : 'mac' };
    sec.setLastValid(known.index, r.seq);
    return { cemi: withTpdu(cemi, r.plainTpdu) };
  }

  function masterReset(code) {
    temp = freshTemp(); white = new Map();
    if (code === 2 || code === 'local') st = fresh();
    else if (code === 7) { st.table = []; st.zones = []; }
    else return;
    touch();
  }
  const exportState = () => ({ ptp: [...st.ptp], bc: [...st.bc], table: st.table.map(hex), ...(st.zones.length ? { zones: st.zones.map(hex) } : {}) });
  function restoreState(d, { dryRun = false } = {}) {
    const ok2 = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 3);
    if (!d || typeof d !== 'object' || !ok2(d.ptp) || !ok2(d.bc) || !Array.isArray(d.table) || d.table.length > maxEntries
      || d.table.some((t) => typeof t !== 'string' || t.length !== ENTRY * 2 || /[^0-9a-f]/i.test(t))
      || (d.zones !== undefined && (!Array.isArray(d.zones) || d.zones.length > maxEntries || d.zones.some((t) => typeof t !== 'string' || t.length !== ZONE_ENTRY * 2 || /[^0-9a-f]/i.test(t))))) throw new RangeError('Security-Proxy-Zustand: ungültige Werte');
    if (dryRun) return;
    st = { ptp: [...d.ptp], bc: [...d.bc], table: d.table.map(unhex), zones: (d.zones ?? []).map(unhex) };
  }
  return {
    addProps, addLteProps, access, whiteFunction, bcTempFunction, unicastBlocked, broadcastBlocked, group, masterReset, exportState, restoreState,
    factoryNew() { st = fresh(); white = new Map(); temp = freshTemp(); },
    describe: () => ({ ptp: st.ptp.map((v) => (v === BLOCK ? 'block' : 'rule')), bc: st.bc.map((v) => (v === BLOCK ? 'block' : 'rule')), groups: st.table.length }),
  };
}
