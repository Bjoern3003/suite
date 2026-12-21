import { parseLData, classify } from './line-scan.js';
import { createSendQueue } from './scan-transport.js';
import { mgmtFrames, parseMgmt, asSystemBroadcast, doaBytes, serialBytes, APCI } from './mgmt-frames.js';
import { hexText } from './hex.js';
import { defaultSleep as pause } from './abort.js';

function pruefeDoa(doa) {
  if (doaBytes(doa).every((x) => x === 0)) throw new RangeError('Domänenadresse 000000000000 ist ungültig');
}

export const BROADCAST_TIMING = { broadcastMs: 3000, conMs: 1500 };

const snHex = (serial) => hexText(serialBytes(serial));

export function createBroadcast({ link, timing = {}, signal = null, queue = null, systemBroadcast = false }) {
  const T = { ...BROADCAST_TIMING, ...timing };
  const q = queue ?? createSendQueue({ link, conMs: T.conMs, signal });

  const sb = (frame) => (systemBroadcast ? asSystemBroadcast(frame) : frame);
  async function collect(frame, waitMs, pick, sbOverride = systemBroadcast, { onAnswer = null, watchForeign = false } = {}) {
    const got = [];
    const heard = new Set();
    const off = link.listen((cemi) => {
      const f = parseLData(cemi);
      if (!f || f.kind !== 'ind' || !f.group || f.dst !== 0) return;
      if (watchForeign && f.src !== link.ia && classify(f)?.apci === APCI.individualAddressRead) { got.foreignRead = true; return; }
      const key = `${f.src}:${f.tpci}:${hexText(f.apdu)}`;
      if (f.repeated && heard.has(key)) return;
      heard.add(key);
      const m = parseMgmt(f);
      const x = m ? pick(m, f) : null;
      if (x !== null && x !== undefined) {
        got.push(x);
        if (onAnswer) { try { onAnswer(x); } catch { } }
      }
    });
    try {
      const r = await q.send(sbOverride ? asSystemBroadcast(frame) : frame);
      if (r?.ok === false) got.requestRepeated = true;
      await pause(waitMs, signal);
    } finally { off(); }
    return got;
  }
  return {
    iaRead: ({ waitMs = T.broadcastMs, hops = 6, onAnswer = null, watchForeign = false } = {}) => collect(mgmtFrames.individualAddressRead(hops), waitMs, (m, f) => (m.type === 'individualAddress' ? f.src : null), undefined, { onAnswer, watchForeign }),
    async iaWrite(newIa) { await q.send(sb(mgmtFrames.individualAddressWrite(newIa))); },
    snRead: (serial, { waitMs = T.broadcastMs } = {}) => { const want = snHex(serial); return collect(mgmtFrames.individualAddressSerialNumberRead(serial), waitMs, (m, f) => (m.type === 'serialNumber' && m.serial === want ? { ia: f.src, serial: m.serial, domain: m.domain } : null)); },
    async snWrite(serial, newIa) { await q.send(sb(mgmtFrames.individualAddressSerialNumberWrite(serial, newIa))); },
    networkParameterRead: (objectType, pid, testInfo = 0, { waitMs = T.broadcastMs, hops = 6 } = {}) => collect(mgmtFrames.networkParameterRead(objectType, pid, testInfo, hops), waitMs,
      (m, f) => (m.type === 'networkParameter' ? { ia: f.src, objectType: m.objectType, pid: m.pid, testInfo: m.testInfo, result: m.result } : null)),
    doaRead: ({ waitMs = T.broadcastMs, hops = 6, systemBroadcast: sbCall = systemBroadcast } = {}) => collect(mgmtFrames.domainAddressRead(hops), waitMs, (m, f) => (m.type === 'domainAddress' && m.doa ? { ia: f.src, doa: m.doa } : null), sbCall),
    async doaWrite(doa, { systemBroadcast: sbCall = systemBroadcast } = {}) { pruefeDoa(doa); const f = mgmtFrames.domainAddressWrite(doa); await q.send(sbCall ? asSystemBroadcast(f) : f); },
    doaSnRead: (serial, { waitMs = T.broadcastMs, systemBroadcast: sbCall = systemBroadcast } = {}) => { const want = snHex(serial); return collect(mgmtFrames.domainAddressSerialNumberRead(serial), waitMs,
      (m, f) => (m.type === 'domainAddressSerialNumber' && m.doa && m.serial === want ? { ia: f.src, serial: m.serial, doa: m.doa } : null), sbCall); },
    async doaSnWrite(serial, doa, { systemBroadcast: sbCall = systemBroadcast } = {}) { pruefeDoa(doa); const f = mgmtFrames.domainAddressSerialNumberWrite(serial, doa); await q.send(sbCall ? asSystemBroadcast(f) : f); },
    serialsInProgMode: ({ waitMs = T.broadcastMs, hops = 6, systemBroadcast: sbCall = systemBroadcast } = {}) => collect(mgmtFrames.systemNetworkParameterRead(0, 11, 1, hops), waitMs,
      (m, f) => (m.type === 'systemNetworkParameter' && m.objectType === 0 && m.pid === 11 && m.result.length >= 6 ? { ia: f.src, serial: [...m.result.subarray(0, 6)].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('') } : null), sbCall),
    dispose() { if (!queue) q.dispose(); },
  };
}
