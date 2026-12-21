import { parseLData, classify } from '../bridge/editor-core.mjs';
import { createSendQueue, createTlConnection } from '../bridge/editor-core.mjs';
import { frames } from './frames.mjs';
import { DUMMY_FAST_FACTOR } from '../device/switches.mjs';
import { withRf } from '../bus/rf-frame.mjs';
import { senderKey } from '../device/rf-link.mjs';

export const toolTiming = (factor = DUMMY_FAST_FACTOR) => ({ ackMs: Math.round(1000 * factor), repeats: 3, conMs: Math.round(1000 * factor), replyMs: Math.round(2000 * factor), graceMs: Math.round(300 * factor), ackDupMs: Math.round(1000 * factor) });
export const TOOL_FAST = toolTiming();
const hexOf = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createTool(link, { timing = {} } = {}) {
  const T = { ...TOOL_FAST, ...timing };
  const queue = createSendQueue({ link, allow: () => true, conMs: T.conMs });
  const cleanups = [];
  const lfns = new Map();

  async function open(dst, { connect = true } = {}) {
    const conn = createTlConnection({ ia: dst, own: link.ia, queue, timing: T });
    const off = link.listen((cemi) => { const f = parseLData(cemi); if (f) conn.onFrame(f, classify(f)); });
    cleanups.push(off);
    if (connect) await conn.connect();
    const ask = async (build, test) => conn.request(build, test ? (f, c) => test(c.apci, f.apdu) : null);
    const apduOf = (r) => r?.f?.apdu;
    const s = {
      conn, dst,
      release: off,
      raw: ask,
      connect: () => conn.connect(),
      disconnect: () => conn.close(),
      async dd() { const r = await ask((q) => frames.deviceDescriptorRead(dst, q), (apci) => (apci & 0x3c0) === 0x340); const a = apduOf(r); return a && a.length >= 3 ? (a[1] << 8) | a[2] : null; },
      async memRead(address, n) {
        const a = apduOf(await ask((q) => frames.memoryRead(dst, q, address, n), (apci) => (apci & 0x3c0) === 0x240));
        return a ? { n: a[0] & 0x3f, address: (a[1] << 8) | a[2], data: [...a.subarray(3)] } : null;
      },
      async memWrite(address, bytes, { reply = false } = {}) {
        const r = await ask((q) => frames.memoryWrite(dst, q, address, bytes), reply ? (apci) => (apci & 0x3c0) === 0x240 : null);
        if (!reply) return r !== null;
        const a = apduOf(r);
        return a ? { n: a[0] & 0x3f, address: (a[1] << 8) | a[2], data: [...a.subarray(3)] } : null;
      },
      async memBitWrite(address, and, xor, { reply = false } = {}) {
        const r = await ask((q) => frames.memoryBitWrite(dst, q, address, and, xor), reply ? (apci) => (apci & 0x3c0) === 0x240 : null);
        if (!reply) return r !== null;
        const a = apduOf(r);
        return a ? { n: a[0] & 0x3f, address: (a[1] << 8) | a[2], data: [...a.subarray(3)] } : null;
      },
      async memExRead(address, n) {
        const a = apduOf(await ask((q) => frames.memoryExtendedRead(dst, q, address, n), (apci) => apci === 0x1fe));
        return a ? { returnCode: a[1], address: (a[2] << 16) | (a[3] << 8) | a[4], data: [...a.subarray(5)] } : null;
      },
      async memExWrite(address, bytes) {
        const a = apduOf(await ask((q) => frames.memoryExtendedWrite(dst, q, address, bytes), (apci) => apci === 0x1fc));
        return a ? { returnCode: a[1], address: (a[2] << 16) | (a[3] << 8) | a[4], crc: a.length >= 7 ? (a[5] << 8) | a[6] : null } : null;
      },
      async userMemRead(address, n) {
        const a = apduOf(await ask((q) => frames.userMemoryRead(dst, q, address, n), (apci) => apci === 0x2c1));
        return a ? { n: a[1] & 15, address: ((a[1] >> 4) << 16) | (a[2] << 8) | a[3], data: [...a.subarray(4)] } : null;
      },
      async userMemWrite(address, bytes) { return (await ask((q) => frames.userMemoryWrite(dst, q, address, bytes), null)) !== null; },
      async propRead(object, pid, { count = 1, start = 1 } = {}) {
        const a = apduOf(await ask((q) => frames.propertyRead(dst, q, object, pid, count, start), (apci, ap) => apci === 0x3d6 && ap[1] === object && ap[2] === pid));
        return a ? { count: a[3] >> 4, start: ((a[3] & 15) << 8) | a[4], data: [...a.subarray(5)] } : null;
      },
      async propWrite(object, pid, bytes, { count = 1, start = 1 } = {}) {
        const a = apduOf(await ask((q) => frames.propertyWrite(dst, q, object, pid, bytes, count, start), (apci, ap) => apci === 0x3d6 && ap[1] === object && ap[2] === pid));
        return a ? { count: a[3] >> 4, start: ((a[3] & 15) << 8) | a[4], data: [...a.subarray(5)] } : null;
      },
      async propDesc(object, pid, index = 0) {
        const a = apduOf(await ask((q) => frames.propertyDescriptionRead(dst, q, object, pid, index), (apci, ap) => apci === 0x3d9 && ap[1] === object));
        return a ? { pid: a[2], index: a[3], writable: !!(a[4] & 0x80), type: a[4] & 0x3f, max: (a[5] << 8) | a[6], readLevel: a[7] >> 4, writeLevel: a[7] & 15 } : null;
      },
      async extPropRead(type, inst, pid, { count = 1, start = 1 } = {}) {
        const a = apduOf(await ask((q) => frames.extPropertyRead(dst, q, type, inst, pid, count, start), (apci) => apci === 0x1cd));
        return a ? { count: a[6], start: (a[7] << 8) | a[8], data: [...a.subarray(9)], returnCode: a[6] === 0 ? a[9] : 0 } : null;
      },
      async extPropWrite(type, inst, pid, bytes, { count = 1, start = 1, confirmed = true } = {}) {
        const a = apduOf(await ask((q) => frames.extPropertyWrite(dst, q, type, inst, pid, bytes, count, start, { confirmed }), confirmed ? (apci) => apci === 0x1cf : null));
        return a && confirmed ? { count: a[6], start: (a[7] << 8) | a[8], returnCode: a[9] } : null;
      },
      async extPropDesc(type, inst, pid, index = 0) {
        const a = apduOf(await ask((q) => frames.extPropertyDescriptionRead(dst, q, type, inst, pid, index), (apci) => apci === 0x1d3));
        return a ? { pid: ((a[4] & 15) << 8) | a[5], index: a[7], writable: !!(a[12] & 0x80), type: a[12] & 0x3f, max: (a[13] << 8) | a[14], readLevel: a[15] >> 4, writeLevel: a[15] & 15 } : null;
      },
      async functionExt(type, inst, pid, bytes = [], { read = false } = {}) {
        const a = apduOf(await ask((q) => frames.functionPropertyExt(dst, q, type, inst, pid, bytes, { read }), (apci) => apci === 0x1d6));
        return a ? { type: (a[1] << 8) | a[2], inst: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], returnCode: a[6] ?? null, data: [...a.subarray(7)] } : null;
      },
      async loadEvent(object, bytes) {
        const a = apduOf(await ask((q) => frames.loadEvent(dst, q, object, bytes), (apci, ap) => apci === 0x3d6 && ap[1] === object && ap[2] === 5));
        return a && a[3] >> 4 ? a[5] : null;
      },
      async lsmState(object) { const r = await s.propRead(object, 5); return r?.count ? r.data[0] : null; },
      async runEvent(object, bytes) {
        const a = apduOf(await ask((q) => frames.runEvent(dst, q, object, bytes), (apci, ap) => apci === 0x3d6 && ap[1] === object && ap[2] === 6));
        return a && a[3] >> 4 ? a[5] : null;
      },
      async runState(object) { const r = await s.propRead(object, 6); return r?.count ? r.data[0] : null; },
      async authorize(key) { const a = apduOf(await ask((q) => frames.authorizeRequest(dst, q, key), (apci) => apci === 0x3d2)); return a ? a[1] : null; },
      async keyWrite(level, key) { const a = apduOf(await ask((q) => frames.keyWrite(dst, q, level, key), (apci) => apci === 0x3d4)); return a ? a[1] : null; },
      async adc(channel, count = 1) { const a = apduOf(await ask((q) => frames.adcRead(dst, q, channel, count), (apci) => (apci & 0x3c0) === 0x1c0)); return a ? { count: a[1], sum: (a[2] << 8) | a[3] } : null; },
      async restart() { return (await ask((q) => frames.restart(dst, q), null)) !== null; },
      async filterTableOpen() { return (await ask((q) => frames.filterTableOpen(dst, q), null)) !== null; },
      async filterTableRead(address, n) {
        const a = apduOf(await ask((q) => frames.filterTableRead(dst, q, address, n), (apci) => apci === 0x3c2));
        return a ? { n: a[1], address: (a[2] << 8) | a[3], data: [...a.subarray(4)] } : null;
      },
      async filterTableWrite(address, bytes, { reply = false, n } = {}) {
        const r = await ask((q) => frames.filterTableWrite(dst, q, address, bytes, n), reply ? (apci) => apci === 0x3c2 : null);
        if (!reply) return r !== null;
        const a = apduOf(r);
        return a ? { n: a[1], address: (a[2] << 8) | a[3], data: [...a.subarray(4)] } : null;
      },
      async routerMemoryRead(address, n) {
        const a = apduOf(await ask((q) => frames.routerMemoryRead(dst, q, address, n), (apci) => apci === 0x3c9));
        return a ? { n: a[1], address: (a[2] << 8) | a[3], data: [...a.subarray(4)] } : null;
      },
      async routerMemoryWrite(address, bytes, { reply = false, n } = {}) {
        const r = await ask((q) => frames.routerMemoryWrite(dst, q, address, bytes, n), reply ? (apci) => apci === 0x3c9 : null);
        if (!reply) return r !== null;
        const a = apduOf(r);
        return a ? { n: a[1], address: (a[2] << 8) | a[3], data: [...a.subarray(4)] } : null;
      },
      async routerStatusRead() { const a = apduOf(await ask((q) => frames.routerStatusRead(dst, q), (apci) => apci === 0x3ce)); return a ? a[1] : null; },
      async routerStatusWrite(fn, { reply = false } = {}) {
        const r = await ask((q) => frames.routerStatusWrite(dst, q, fn), reply ? (apci) => apci === 0x3ce : null);
        return reply ? apduOf(r)?.[1] ?? null : r !== null;
      },
      async functionCommand(object, pid, service, info = []) {
        const a = apduOf(await ask((q) => frames.functionPropertyCommand(dst, q, object, pid, service, info), (apci, ap) => apci === 0x2c9 && ap[1] === object && ap[2] === pid));
        return a ? { object: a[1], pid: a[2], returnCode: a[3], service: a[4], info: [...a.subarray(5)] } : null;
      },
      async functionRaw(object, pid, bytes = [], { read = false } = {}) {
        const a = apduOf(await ask((q) => frames.functionPropertyRaw(dst, q, object, pid, bytes, { read }), (apci, ap) => apci === 0x2c9 && ap[1] === object && ap[2] === pid));
        return a ? { object: a[1], pid: a[2], returnCode: a[3], rest: [...a.subarray(4)] } : null;
      },
      async functionState(object, pid, service, info = []) {
        const a = apduOf(await ask((q) => frames.functionPropertyStateRead(dst, q, object, pid, service, info), (apci, ap) => apci === 0x2c9 && ap[1] === object && ap[2] === pid));
        return a ? { object: a[1], pid: a[2], returnCode: a[3], service: a[4], info: [...a.subarray(5)] } : null;
      },
      async masterReset(eraseCode, channel = 0) {
        const a = apduOf(await ask((q) => frames.masterReset(dst, q, eraseCode, channel), (apci) => (apci & 0x3c0) === 0x380 && !!(apci & 0x20)));
        return a ? { errorCode: a[1], processTime: (a[2] << 8) | a[3] } : null;
      },
    };
    return s;
  }

  const collect = (waitMs, pick) => {
    const got = [];
    const off = link.listen((cemi) => {
      const f = parseLData(cemi);
      if (!f || f.kind !== 'ind' || !f.group || f.dst !== 0) return;
      const c = classify(f);
      const x = pick(f, c, cemi);
      if (x) got.push(x);
    });
    return async () => { await wait(waitMs); off(); return got; };
  };
  return {
    open, queue,
    async iaRead({ waitMs = 20 } = {}) { const done = collect(waitMs, (f, c) => (c.apci === 0x140 ? f.src : null)); await queue.send(frames.individualAddressRead()); return done(); },
    async iaWrite(ia) { await queue.send(frames.individualAddressWrite(ia)); },
    async snRead(serial, { waitMs = 20 } = {}) { const done = collect(waitMs, (f, c) => (c.apci === 0x3dd ? { ia: f.src, serial: hexOf(f.apdu.subarray(1, 7)) } : null)); await queue.send(frames.individualAddressSerialNumberRead(serial)); return done(); },
    async networkParameterRead(objectType, pid, testInfo = 0, { waitMs = 20, hops = 6, full = false } = {}) {
      const done = collect(waitMs, (f, c, cemi) => (c.apci === 0x3db ? { ia: f.src, objectType: (f.apdu[1] << 8) | f.apdu[2], pid: f.apdu[3], testInfo: f.apdu[4], result: (f.apdu[5] << 8) | f.apdu[6], ...(full ? { data: [...f.apdu.subarray(4)], hops: (cemi[2 + cemi[1] + 1] >> 4) & 7 } : {}) } : null));
      await queue.send(frames.networkParameterRead(objectType, pid, testInfo, hops));
      return done();
    },
    async snWrite(serial, ia) { await queue.send(frames.individualAddressSerialNumberWrite(serial, ia)); },
    async domainAddressRead({ waitMs = 20 } = {}) { const done = collect(waitMs, (f, c) => (c.apci === 0x3e2 ? { ia: f.src, doa: hexOf(f.apdu.subarray(1, 7)) } : null)); await queue.send(frames.domainAddressRead()); return done(); },
    async domainAddressWrite(doa) { await queue.send(frames.domainAddressWrite(doa)); },
    async domainAddressSnRead(serial, { waitMs = 20 } = {}) { const done = collect(waitMs, (f, c) => (c.apci === 0x3ed ? { ia: f.src, serial: hexOf(f.apdu.subarray(1, 7)), doa: hexOf(f.apdu.subarray(7, 13)) } : null)); await queue.send(frames.domainAddressSerialNumberRead(serial)); return done(); },
    async domainAddressSnWrite(serial, doa) { await queue.send(frames.domainAddressSerialNumberWrite(serial, doa)); },
    async rfGroupWrite({ serial, ga, data = [1], src = 0x05ff, lfn } = {}) {
      const sn = typeof serial === 'string' ? Array.from({ length: 6 }, (_, i) => parseInt(serial.replace(/[\s:_-]/g, '').slice(i * 2, i * 2 + 2), 16)) : [...serial];
      const small = data.length === 1 && data[0] < 0x40;
      const apdu = small ? [0x80 | data[0]] : [0x80, ...data];
      const plain = Uint8Array.from([0x11, 0, 0xbc, 0xe0, src >> 8, src & 0xff, ga >> 8, ga & 0xff, apdu.length, 0x00, ...apdu]);
      const addr = Uint8Array.from(sn);
      const key = senderKey({ aet: 0, addr }, src);
      const own = () => { const v = lfns.get(key) ?? 0; lfns.set(key, (v + 1) & 7); return v; };
      const n = lfn ?? (link.nextLfn ? link.nextLfn(key) : link.rf ? 0xff : own());
      const cemi = withRf(plain, { addr, aet: 0 });
      cemi[2 + 2 + 7] = n;
      await queue.send(cemi);
      return cemi;
    },
    dispose() { for (const off of cleanups) off(); queue.dispose(); },
  };
}
