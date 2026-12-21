import { createSecureSession, serialOctets, openSecureFrameSeq } from '../../../shared/server/knx-secure/session.js';
import { parseLData } from '../../../shared/core/line-scan.js';
import { IaProgramError } from '../../../shared/core/ia-program.js';
import { candidates, noteSync } from '../../core/load-secure.js';

const SYNC_MS = 6000;
const APCI_SN_READ = 0x3dc;
const APCI_SN_RESPONSE = 0x3dd;
const APCI_SN_WRITE = 0x3de;
const APCI_DOA_SN_READ = 0x3ec;
const APCI_DOA_SN_RESPONSE = 0x3ed;
const APCI_DOA_SN_WRITE = 0x3ee;
const hex = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(Object.assign(new Error('Abgebrochen'), { name: 'AbortError' })); return; }
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('Abgebrochen'), { name: 'AbortError' })); }, { once: true });
});

export async function withSecureIa({ link, secure, signal = null, timing = {}, now = undefined, ia = null }, fn) {
  const ss = createSecureSession({ seq: secure.sequence ?? 0, ...(now ? { now } : {}) });
  let key = null;
  let remote = 0;
  let source = null;
  const sec = {
    serial: secure.serial ?? null,
    get keySource() { return source; },
    async prepare({ serial, onState = () => {}, system = true } = {}) {
      const sn = serial ?? secure.serial;
      if (!sn) throw new IaProgramError('serialNoReply', { serial: '' });
      onState({ phase: 'secureSync' });
      const list = candidates({ keys: secure.keys, commissioning: secure.commissioning });
      for (const cand of list) {
        if (signal?.aborted) throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
        const got = await ss.syncBroadcast(link, { serial: sn, key: cand.key, system, waitMs: timing.secureSyncMs ?? SYNC_MS });
        if (got) { key = cand.key; remote = got.remote; source = cand.source; noteSync(ia); return; }
      }
      throw new IaProgramError('secureNoSync', { tried: list.map((x) => x.source), commissioning: secure.commissioning });
    },
    async doaSnWrite(serial, doa, { system = true } = {}) {
      await ss.broadcast(link, APCI_DOA_SN_WRITE, [...serialOctets(serial), ...serialOctets(doa)], { key, system, sbc: true });
    },
    async doaSnRead(serial, { waitMs = 1000, system = true } = {}) {
      return collect(serial, APCI_DOA_SN_READ, APCI_DOA_SN_RESPONSE, 14, (t, f, sn) => ({ ia: f.src, serial: sn, doa: hex(t.subarray(8, 14)) }), { waitMs, system, sbc: true });
    },
    async snWrite(serial, newIa) {
      await ss.broadcast(link, APCI_SN_WRITE, [...serialOctets(serial), (newIa >> 8) & 0xff, newIa & 0xff, 0, 0, 0, 0], { key, system: false, sbc: false });
    },
    bind() {
      if (!key) return null;
      const h = ss.bind({ src: link.ia, key });
      h.setRemote(remote);
      return { ...h, open(cemi) { const r = h.open(cemi); const n = h.remote(); if (n !== null && n > remote) remote = n; return r; } };
    },
    async snRead(serial, { waitMs = 1000 } = {}) {
      return collect(serial, APCI_SN_READ, APCI_SN_RESPONSE, 8, (t, f, sn) => ({ ia: f.src, serial: sn, domain: hex(t.subarray(8)) }), { waitMs, system: false, sbc: false });
    },
  };
  async function collect(serial, request, response, min, pick, { waitMs, system, sbc }) {
    const want = hex(serialOctets(serial));
    const got = [];
    const off = link.listen((cemi) => {
      const f = parseLData(cemi);
      if (!f || f.kind !== 'ind' || !f.group || f.dst !== 0) return;
      const o = openSecureFrameSeq(f, [key], { group: true });
      if (!o || o.seq < remote) return;
      const t = o.plainTpdu;
      if (t.length < min || (((t[0] & 3) << 8) | t[1]) !== response) return;
      remote = o.seq + 1;
      const sn = hex(t.subarray(2, 8));
      if (sn === want) got.push(pick(t, f, sn));
    });
    try {
      await ss.broadcast(link, request, [...serialOctets(serial)], { key, system, sbc });
      await sleep(waitMs, signal);
    } finally { off(); }
    return got;
  }
  try { return await fn(sec); } finally {
    try { secure.onSecure({ kind: 'sequence', sequence: Math.max(ss.seq, remote - 1) }); } catch { }
  }
}
