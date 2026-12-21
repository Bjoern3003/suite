import { buildLData } from '../bridge/editor-core.mjs';
import { createTool } from './tool.mjs';
import { createSecureSession, openSecureFrame, sealData, ETS_SEQ_EPOCH, etsSequence, randomOctets } from '../bridge/server-secure.mjs';
import { fdskOf, serialBytes } from '../device/secure/fdsk.mjs';

export { ETS_SEQ_EPOCH, etsSequence };
const extAddr = (type, inst, pid) => [type >> 8, type & 0xff, (inst >> 4) & 0xff, ((inst & 15) << 4) | ((pid >> 8) & 15), pid & 0xff];
const innerApci = (t) => ((t[0] & 3) << 8) | (t[1] ?? 0);

export function createSecureTool(link, { timing = {}, now = Date.now, random = randomOctets } = {}) {
  const tool = createTool(link, { timing });
  const ss = createSecureSession({ now, random });
  const own = () => link.ia;
  const T = { replyMs: 200, ...timing };
  const cleanups = [];

  const decode = (f, keys, opts) => openSecureFrame(f, keys, opts);

  const sync = ({ serial, key = fdskOf(serialBytes(serial)), system = true, waitMs = T.replyMs } = {}) => ss.syncBroadcast(link, { serial, key, system, waitMs });

  async function open(dst, { key }) {
    const s = await tool.open(dst);
    let current = Uint8Array.from(key);
    let pending = null;
    const ask = (apci, bytes, test) => new Promise((resolve) => {
      let inner = null;
      s.conn.request(
        (q) => {
          const plain = Uint8Array.from([0x40 | ((q & 15) << 2) | ((apci >> 8) & 3), apci & 0xff, ...bytes]);
          const t = ss.sealTpdu({ key: current, src: own(), dst, plainTpdu: plain });
          return buildLData({ dst, tpci: t[0], apdu: t.subarray(1) });
        },
        test ? (f) => {
          const p = decode(f, pending ? [pending, current] : [current]);
          if (!p || !test(innerApci(p), p.subarray(1))) return false;
          inner = p;
          return true;
        } : null,
      ).then((r) => resolve(test ? inner : r !== null));
    });
    const sess = {
      plain: s, dst,
      key: () => Uint8Array.from(current),
      setKey: (k) => { current = Uint8Array.from(k); },
      disconnect: () => s.disconnect(),
      async dd() { const p = await ask(0x300, [], (a) => (a & 0x3c0) === 0x340); return p && p.length >= 4 ? (p[2] << 8) | p[3] : null; },
      async propRead(obj, pid, { count = 1, start = 1 } = {}) {
        const p = await ask(0x3d5, [obj, pid, (count << 4) | ((start >> 8) & 15), start & 0xff], (a, d) => a === 0x3d6 && d[1] === obj && d[2] === pid);
        return p ? { count: p[4] >> 4, start: ((p[4] & 15) << 8) | p[5], data: [...p.subarray(6)] } : null;
      },
      async propWrite(obj, pid, data, count = 1, start = 1) {
        const p = await ask(0x3d7, [obj, pid, (count << 4) | ((start >> 8) & 15), start & 0xff, ...data], (a, d) => a === 0x3d6 && d[1] === obj && d[2] === pid);
        return p ? { count: p[4] >> 4, start: ((p[4] & 15) << 8) | p[5], data: [...p.subarray(6)] } : null;
      },
      async extRead(type, inst, pid, count = 1, start = 1) {
        const p = await ask(0x1cc, [...extAddr(type, inst, pid), count, start >> 8, start & 0xff], (a) => a === 0x1cd);
        return p ? { count: p[7], start: (p[8] << 8) | p[9], data: [...p.subarray(10)] } : null;
      },
      async extWrite(type, inst, pid, data, count = 1, start = 1) {
        const p = await ask(0x1ce, [...extAddr(type, inst, pid), count, start >> 8, start & 0xff, ...data], (a) => a === 0x1cf);
        return p ? { count: p[7], start: (p[8] << 8) | p[9], returnCode: p[10] } : null;
      },
      async fnCommand(type, inst, pid, data) {
        const p = await ask(0x1d4, [...extAddr(type, inst, pid), ...data], (a) => a === 0x1d6);
        return p ? { returnCode: p[7], data: [...p.subarray(8)] } : null;
      },
      async fnState(type, inst, pid, data) {
        const p = await ask(0x1d5, [...extAddr(type, inst, pid), ...data], (a) => a === 0x1d6);
        return p ? { returnCode: p[7], data: [...p.subarray(8)] } : null;
      },
      async functionCommand(obj, pid, data) {
        const p = await ask(0x2c7, [obj, pid, ...data], (a, d) => a === 0x2c9 && d[1] === obj && d[2] === pid);
        return p ? { returnCode: p[4], data: [...p.subarray(5)] } : null;
      },
      async loadEvent(obj, bytes) {
        const r = await sess.propWrite(obj, 5, Array.from({ length: 10 }, (_, i) => bytes[i] ?? 0));
        return r && r.count ? r.data[0] : null;
      },
      async memExWrite(address, data) {
        const p = await ask(0x1fb, [data.length, (address >> 16) & 0xff, (address >> 8) & 0xff, address & 0xff, ...data], (a) => a === 0x1fc);
        return p ? p[2] : null;
      },
      async masterReset(erase, channel = 0) {
        const p = await ask(0x381, [erase, channel], (a) => a === 0x3a1);
        return p ? { error: p[2], processTime: (p[3] << 8) | p[4] } : null;
      },
      restart: () => ask(0x380, [], null),
      async toolKeyWrite(key) {
        pending = Uint8Array.from(key);
        try {
          const r = await sess.extWrite(17, 1, 56, [...key]);
          if (r && r.returnCode === 0) current = Uint8Array.from(key);
          return r;
        } finally { pending = null; }
      },
    };
    return sess;
  }

  const secureBroadcast = (apci, bytes, { key, system = true } = {}) => ss.broadcast(link, apci, bytes, { key, system });

  async function groupWrite(ga, data, { key = null, conf = true, seq: s = null } = {}) {
    const plain = Uint8Array.from(data.length === 1 && data[0] < 0x40 ? [0x00, 0x80 | data[0]] : [0x00, 0x80, ...data]);
    const t = key ? (s !== null ? sealData({ key, seq: s, src: own(), dst: ga, group: true, tool: false, conf, plainTpdu: plain }) : ss.sealTpdu({ key, src: own(), dst: ga, group: true, tool: false, conf, plainTpdu: plain })) : plain;
    await link.send(buildLData({ dst: ga, tpci: t[0], apdu: t.subarray(1), group: true }));
  }

  return {
    tool, sync, open, secureBroadcast, groupWrite, decode,
    session: ss,
    get seq() { return ss.seq; },
    set seq(v) { ss.seq = v; },
    dispose() { for (const c of cleanups.splice(0)) c(); tool.dispose(); },
  };
}
