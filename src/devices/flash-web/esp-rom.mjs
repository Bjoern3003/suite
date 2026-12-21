import { md5Hex } from './md5.mjs';
import { infoRegisters, spiFlashRegs, decodeChipInfo, spiPadRegisters, spiAttachValue } from './esp-chip-info.mjs';

export const IMAGE_ADDRESS = Object.freeze({ factory: 0x0, app: 0x10000 });
export const CMD = Object.freeze({
  FLASH_BEGIN: 0x02, FLASH_DATA: 0x03, FLASH_END: 0x04, SYNC: 0x08, FLASH_DEFL_BEGIN: 0x10, FLASH_DEFL_DATA: 0x11, FLASH_DEFL_END: 0x12, WRITE_REG: 0x09, READ_REG: 0x0A, SPI_SET_PARAMS: 0x0B, SPI_ATTACH: 0x0D, CHANGE_BAUDRATE: 0x0F, SPI_FLASH_MD5: 0x13, GET_SECURITY_INFO: 0x14,
});
export const ROM_BAUD = 115200;
export const FLASH_WRITE_SIZE = 0x400;
export const CHECKSUM_MAGIC = 0xEF;
export const MAGIC_REG_ADDR = 0x40001000;
export const IMAGE_MAGIC = 0xE9;
export const USB_JTAG_SERIAL = Object.freeze({ vid: 0x303A, pid: 0x1001 });
const T = Object.freeze({ default: 3000, sync: 100, mdPerMb: 8000, erasePerMb: 30000, writePerMb: 40000, deflBlockMax: 20000, resetDelay: 50, extraResetDelay: 550, connectAttempts: 7, syncTries: 5, blockAttempts: 3 });

export const CHIPS = Object.freeze({
  esp32: { name: 'ESP32', imageChipId: 0, magic: 0x00F01D83, bootloader: 0x1000, beginExtra: false },
  esp32s2: { name: 'ESP32-S2', imageChipId: 2, magic: 0x000007C6, bootloader: 0x1000, beginExtra: true },
  esp32c3: { name: 'ESP32-C3', imageChipId: 5, magic: null, bootloader: 0x0, beginExtra: true },
  esp32s3: { name: 'ESP32-S3', imageChipId: 9, magic: null, bootloader: 0x0, beginExtra: true },
  esp32c2: { name: 'ESP32-C2', imageChipId: 12, magic: null, bootloader: 0x0, beginExtra: true },
  esp32c6: { name: 'ESP32-C6', imageChipId: 13, magic: null, bootloader: 0x0, beginExtra: true },
  esp32h2: { name: 'ESP32-H2', imageChipId: 16, magic: null, bootloader: 0x0, beginExtra: true },
  esp32p4: { name: 'ESP32-P4', imageChipId: 18, magic: null, bootloader: 0x2000, beginExtra: true },
  esp32c61: { name: 'ESP32-C61', imageChipId: 20, magic: null, bootloader: 0x0, beginExtra: true },
  esp32c5: { name: 'ESP32-C5', imageChipId: 23, magic: null, bootloader: 0x2000, beginExtra: true },
  esp32h21: { name: 'ESP32-H21', imageChipId: 25, magic: null, bootloader: 0x0, beginExtra: true },
  esp32h4: { name: 'ESP32-H4', imageChipId: 28, magic: null, bootloader: 0x2000, beginExtra: true },
});

export class EspFlashError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'EspFlashError';
    this.code = code;
    this.detail = detail;
    this.trace = [];
    this.lastStep = null;
  }
}

export function formatTrace(trace = [], error = null, labels = {}) {
  const errorLabel = labels.error ?? 'Fehler';
  const lines = trace.map((s) => `+${String(s.at).padStart(6)} ms  ${s.step}${s.detail ? `  ${s.detail}` : ''}`);
  return [error ? `${errorLabel}: ${error.code ?? 'error'}${error.detail ? ` – ${error.detail}` : ''}` : null, ...lines].filter((x) => x !== null).join('\n');
}

export function slipEncode(bytes) {
  const out = [0xC0];
  for (const b of bytes) {
    if (b === 0xDB) out.push(0xDB, 0xDD);
    else if (b === 0xC0) out.push(0xDB, 0xDC);
    else out.push(b);
  }
  out.push(0xC0);
  return Uint8Array.from(out);
}

export class SlipDecoder {
  constructor() { this.reset(); }
  reset() { this.buf = null; this.esc = false; }
  push(bytes) {
    const packets = [];
    for (const b of bytes) {
      if (b === 0xC0) {
        if (this.buf && this.buf.length) packets.push(Uint8Array.from(this.buf));
        this.buf = [];
        this.esc = false;
      } else if (this.buf) {
        if (this.esc) { this.buf.push(b === 0xDC ? 0xC0 : b === 0xDD ? 0xDB : b); this.esc = false; }
        else if (b === 0xDB) this.esc = true;
        else this.buf.push(b);
      }
    }
    return packets;
  }
}

export function checksum(data) {
  let s = CHECKSUM_MAGIC;
  for (const b of data) s ^= b;
  return s;
}

const u32 = (...vals) => { const a = new Uint8Array(vals.length * 4); const dv = new DataView(a.buffer); vals.forEach((v, i) => dv.setUint32(i * 4, v >>> 0, true)); return a; };
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

export function buildCommand(op, data = new Uint8Array(0), chk = 0) {
  const head = new Uint8Array(8);
  const dv = new DataView(head.buffer);
  dv.setUint8(0, 0); dv.setUint8(1, op); dv.setUint16(2, data.length, true); dv.setUint32(4, chk >>> 0, true);
  return concat(head, data);
}

export function parseResponse(p) {
  if (p.length < 8 || p[0] !== 1) return null;
  const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
  return { op: p[1], val: dv.getUint32(4, true), data: p.subarray(8) };
}

export function classicReset(delayMs = T.resetDelay) {
  return [{ dtr: false }, { rts: true }, { wait: 100 }, { dtr: true }, { rts: false }, { wait: delayMs }, { dtr: false }];
}
export function usbJtagReset() {
  return [{ rts: false }, { dtr: false }, { wait: 100 }, { dtr: true }, { rts: false }, { wait: 100 }, { rts: true }, { dtr: false }, { rts: true }, { wait: 100 }, { dtr: false }, { rts: false }];
}
export function hardReset(usb = false) {
  return usb ? [{ rts: true }, { wait: 200 }, { rts: false }, { wait: 200 }] : [{ rts: true }, { wait: 100 }, { rts: false }];
}
export function resetStrategies(usbInfo) {
  const jtag = usbInfo?.usbVendorId === USB_JTAG_SERIAL.vid && usbInfo?.usbProductId === USB_JTAG_SERIAL.pid;
  return jtag ? [usbJtagReset()] : [classicReset(T.resetDelay), classicReset(T.extraResetDelay)];
}

export function identifyChip({ chipId = null, magic = null } = {}) {
  const list = Object.entries(CHIPS);
  if (chipId !== null && chipId !== undefined) { const hit = list.find(([, c]) => c.magic === null && c.imageChipId === chipId); if (hit) return { key: hit[0], ...hit[1] }; }
  if (magic !== null && magic !== undefined) { const hit = list.find(([, c]) => c.magic === magic); if (hit) return { key: hit[0], ...hit[1] }; }
  return null;
}

const FLASH_KB = Object.freeze({ 0x12: 256, 0x13: 512, 0x14: 1024, 0x15: 2048, 0x16: 4096, 0x17: 8192, 0x18: 16384, 0x19: 32768, 0x1A: 65536, 0x1B: 131072, 0x1C: 262144, 0x20: 65536, 0x21: 131072, 0x22: 262144, 0x32: 256, 0x33: 512, 0x34: 1024, 0x35: 2048, 0x36: 4096, 0x37: 8192, 0x38: 16384, 0x39: 32768, 0x3A: 65536 });
const FLASH_KB_ADESTO = Object.freeze({ 0x04: 512, 0x05: 1024, 0x06: 2048, 0x07: 4096, 0x08: 8192, 0x09: 16384 });
export function flashSizeFromId(flashId) {
  if (flashId === null || flashId === undefined) return null;
  const vendor = flashId & 0xFF;
  const kb = vendor === 0x1F ? FLASH_KB_ADESTO[(flashId >> 8) & 0x1F] : FLASH_KB[(flashId >> 16) & 0xFF];
  return kb ? kb * 1024 : null;
}

export async function deflateZlib(bytes) {
  const CS = globalThis.CompressionStream;
  if (typeof CS !== 'function') return null;
  const cs = new CS('deflate');
  const writer = cs.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = cs.readable.getReader();
  const parts = [];
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); }
  return concat(...parts);
}

const isBusy = (e) => /InvalidStateError|SecurityError|NotAllowedError|in use|busy|denied|access|NetworkError/i.test(`${e?.name ?? ''} ${e?.message ?? ''}`);
const hex = (n) => `0x${(n >>> 0).toString(16)}`;

class Link {
  constructor({ port, setTimer, clearTimer, now, deadline, signal, onTrace = null, sleep = null }) {
    Object.assign(this, { port, setTimer, clearTimer, now, deadline, signal, onTrace });
    this.sleepFn = sleep;
    this.t0 = now();
    this.log = [];
    this.relinks = 0;
    this.gone = null;
    this.onDisc = () => { this.gone = 'device disconnected'; this.trace('disconnect', 'the browser reported that the device was removed'); this.abortWake?.(); };
    port.addEventListener?.('disconnect', this.onDisc);
    this.decoder = new SlipDecoder();
    this.packets = [];
    this.pending = null;
    this.state = { dtr: true, rts: true };
    this.abortWake = null;
    if (signal) signal.addEventListener?.('abort', () => this.abortWake?.());
  }

  trace(step, detail = '') {
    const s = { at: Math.max(0, this.now() - this.t0), step, detail: String(detail) };
    this.log.push(s);
    if (this.log.length > 400) this.log.splice(1, 100);
    try { this.onTrace?.(s); } catch { }
  }

  pause(ms) { return this.sleepFn ? this.sleepFn(ms) : new Promise((r) => this.setTimer(r, ms)); }

  async reacquire(reason) {
    this.relinks += 1;
    this.trace('stream', `read stream ended (${reason}); re-acquiring #${this.relinks}`);
    if (this.gone) throw new EspFlashError('port-lost', this.gone);
    if (this.relinks > 25) throw new EspFlashError('port-lost', `read stream ended repeatedly (${reason})`);
    try { this.reader?.releaseLock?.(); } catch { }
    this.pending = null;
    for (let i = 0; i < 10; i += 1) {
      await this.pause(25);
      if (this.gone) throw new EspFlashError('port-lost', this.gone);
      if (this.port.readable) { this.reader = this.port.readable.getReader(); return; }
    }
    throw new EspFlashError('port-lost', `${reason}; the port has no readable stream any more`);
  }

  attach() {
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.relinks = 0;
    this.pending = null;
    this.decoder.reset();
    this.packets = [];
  }

  async release() {
    this.port.removeEventListener?.('disconnect', this.onDisc);
    try { await this.reader?.cancel?.(); } catch { }
    try { this.reader?.releaseLock?.(); } catch { }
    try { this.writer?.releaseLock?.(); } catch { }
    this.reader = null; this.writer = null; this.pending = null;
  }

  checkLive() {
    if (this.signal?.aborted) throw new EspFlashError('aborted');
    if (this.now() >= this.deadline) throw new EspFlashError('timeout', 'overall time limit');
  }

  async pull(ms) {
    this.checkLive();
    const until = Math.min(this.now() + ms, this.deadline);
    for (;;) {
      const wait = Math.max(0, until - this.now());
      this.pending ??= this.reader.read();
      let timer;
      const timeout = new Promise((res) => { timer = this.setTimer(() => res('timeout'), wait); });
      const abort = new Promise((res) => { this.abortWake = () => res('abort'); });
      let r;
      let failure = null;
      try { r = await Promise.race([this.pending, timeout, abort]); }
      catch (e) { this.pending = null; failure = e?.message ?? String(e); }
      finally { this.clearTimer(timer); this.abortWake = null; }
      if (this.gone) throw new EspFlashError('port-lost', this.gone);
      if (r === 'abort') { if (this.signal?.aborted) throw new EspFlashError('aborted'); continue; }
      if (r === 'timeout') { this.checkLive(); return null; }
      if (failure !== null || r.done) {
        this.pending = null;
        await this.reacquire(failure ?? 'stream closed');
        this.checkLive();
        if (this.now() >= until) return null;
        continue;
      }
      this.pending = null;
      this.relinks = 0;
      return r.value;
    }
  }

  async readPacket(ms) {
    const end = this.now() + ms;
    for (;;) {
      if (this.packets.length) return this.packets.shift();
      const left = end - this.now();
      if (left <= 0) return null;
      const chunk = await this.pull(left);
      if (chunk === null) return null;
      this.packets.push(...this.decoder.push(chunk));
    }
  }

  async drain(quietMs = 20) {
    this.decoder.reset(); this.packets = [];
    let text = '';
    for (let i = 0; i < 200; i++) {
      const c = await this.pull(quietMs);
      if (c === null) break;
      for (const b of c) text += String.fromCharCode(b);
    }
    this.decoder.reset(); this.packets = [];
    return text;
  }

  async write(bytes) {
    this.checkLive();
    try { await this.writer.write(bytes); } catch (e) {
      if (this.gone || !this.port.writable) throw new EspFlashError('port-lost', this.gone ?? e?.message ?? String(e));
      this.trace('write', `write failed (${e?.message ?? e}); retrying with a new writer`);
      try { this.writer.releaseLock?.(); } catch { }
      try { this.writer = this.port.writable.getWriter(); await this.writer.write(bytes); } catch (e2) { throw new EspFlashError('port-lost', e2?.message ?? String(e2)); }
    }
  }

  async setSignalRun(steps) {
    if (steps.length === 1 || typeof this.port.setSignalSequence !== 'function') { for (const st of steps) await this.setSignals(st); return; }
    for (const st of steps) {
      if (st.dtr !== undefined) this.state.dtr = st.dtr;
      if (st.rts !== undefined) this.state.rts = st.rts;
      this.trace('signals', `dtr=${this.state.dtr ? 1 : 0} rts=${this.state.rts ? 1 : 0}`);
    }
    try { await this.port.setSignalSequence(steps.map((st) => ({ dataTerminalReady: st.dtr, requestToSend: st.rts }))); }
    catch (e) { throw new EspFlashError('port-lost', `setSignals: ${e?.message ?? e}`); }
  }

  async setSignals(step) {
    if (step.dtr !== undefined) this.state.dtr = step.dtr;
    if (step.rts !== undefined) this.state.rts = step.rts;
    this.trace('signals', `dtr=${this.state.dtr ? 1 : 0} rts=${this.state.rts ? 1 : 0}`);
    try { await this.port.setSignals({ dataTerminalReady: this.state.dtr, requestToSend: this.state.rts }); }
    catch (e) { throw new EspFlashError('port-lost', `setSignals: ${e?.message ?? e}`); }
  }

  async command(op, data = new Uint8Array(0), chk = 0, timeout = T.default) {
    if (op !== CMD.FLASH_DATA && op !== CMD.FLASH_DEFL_DATA) this.trace(`cmd ${hex(op)}`, `${data.length} bytes`);
    await this.write(slipEncode(buildCommand(op, data, chk)));
    for (let i = 0; i < 100; i++) {
      const p = await this.readPacket(timeout);
      if (p === null) throw new EspFlashError('timeout-response', `command ${hex(op)}`);
      const r = parseResponse(p);
      if (!r) continue;
      if (r.op === op) return r;
      if (r.data[0] !== 0 && r.data[1] === 0x05) throw new EspFlashError('command-failed', `command ${hex(op)} not supported (ROM answer 0x05)`);
    }
    throw new EspFlashError('command-failed', `no matching response for ${hex(op)}`);
  }

  async check(what, op, data, chk = 0, respLen = 0, timeout = T.default) {
    const r = await this.command(op, data, chk, timeout);
    if (r.data.length < respLen + 2) {
      if (r.data[0]) throw new EspFlashError('command-failed', `${what}: status ${hex(r.data[0])} reason ${hex(r.data[1])}`);
      throw new EspFlashError('command-failed', `${what}: only ${r.data.length} bytes of status`);
    }
    if (r.data[respLen]) throw new EspFlashError('command-failed', `${what}: status ${hex(r.data[respLen])} reason ${hex(r.data[respLen + 1])}`);
    return respLen > 0 ? r.data.subarray(0, respLen) : r.val;
  }
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function resolveTarget({ image, kind, address }) {
  if (!(image instanceof Uint8Array) || image.length === 0) throw new EspFlashError('bad-args', 'image must be a non-empty Uint8Array');
  if (kind !== undefined && !(kind in IMAGE_ADDRESS)) throw new EspFlashError('bad-args', `unknown kind ${kind}`);
  const addr = kind !== undefined ? IMAGE_ADDRESS[kind] : address;
  if (!Number.isInteger(addr) || addr < 0 || addr % 0x1000) throw new EspFlashError('bad-args', 'address must be a multiple of 0x1000');
  return { address: addr, kind };
}

export function checkImageForChip(image, kind, chip) {
  const idAt = (off) => (image.length >= off + 14 && image[off] === IMAGE_MAGIC ? image[off + 12] | (image[off + 13] << 8) : null);
  const guess = (id) => Object.values(CHIPS).find((c) => c.imageChipId === id)?.name ?? `chip id ${id}`;
  if (kind === 'app') {
    const id = idAt(0);
    if (id === null) throw new EspFlashError('bad-image', 'application image must start with 0xE9');
    if (id !== chip.imageChipId) throw new EspFlashError('bad-image', `image is for ${guess(id)}, device is ${chip.name}`);
    return;
  }
  if (kind !== 'factory') return;
  const own = idAt(chip.bootloader);
  if (own === chip.imageChipId) return;
  if (own !== null) throw new EspFlashError('bad-image', `bootloader at ${hex(chip.bootloader)} is for ${guess(own)}, device is ${chip.name}`);
  for (const off of [0x0, 0x1000, 0x2000]) {
    const id = off === chip.bootloader ? null : idAt(off);
    if (id !== null) throw new EspFlashError('bad-image', `no bootloader at ${hex(chip.bootloader)} for ${chip.name}; found one at ${hex(off)} (probably ${guess(id)})`);
  }
  throw new EspFlashError('bad-image', `no bootloader header (0xE9) at ${hex(chip.bootloader)} for ${chip.name}`);
}

function createSession({ port, usbInfo, onProgress, signal, limit, setTimer, clearTimer, sleep, now, timeouts, onTrace, connectAttempts }) {
  const to = { ...T, ...timeouts };
  const progress = (phase, done = 0, total = 1) => { try { onProgress({ phase, done, total }); } catch { } };
  const link = new Link({ port, setTimer, clearTimer, now, deadline: now() + limit, signal, onTrace, sleep });
  const info = usbInfo ?? (typeof port.getInfo === 'function' ? port.getInfo() : undefined);
  const jtag = info?.usbVendorId === USB_JTAG_SERIAL.vid && info?.usbProductId === USB_JTAG_SERIAL.pid;
  const runPlan = async (plan, live = true) => {
    for (let i = 0; i < plan.length; i += 1) {
      const st = plan[i];
      if (live) link.checkLive();
      if (st.wait) { await sleep(st.wait); continue; }
      const run = [st];
      if (typeof port.setSignalSequence === 'function') while (plan[i + 1] && !plan[i + 1].wait) { i += 1; run.push(plan[i]); }
      await link.setSignalRun(run);
    }
  };
  return { port, link, to, progress, runPlan, sleep, jtag, usbInfo: info, connectAttempts, opened: false, resetStarted: false };
}

function annotate(s, e) {
  if (e instanceof EspFlashError) { s.link.trace('error', e.code + (e.detail ? `: ${e.detail}` : '')); e.trace = s.link.log; e.lastStep = s.link.log.filter((x) => x.step !== 'error').at(-1) ?? null; }
}

async function closeSession(s) {
  await s.link.release();
  if (s.opened) { try { await s.port.close(); } catch { } }
}

async function connectBootloader(s) {
  const { port, link, to, progress, runPlan, sleep, usbInfo: info, connectAttempts } = s;
  link.checkLive();
  if (!s.opened) {
    try { await port.open({ baudRate: ROM_BAUD, bufferSize: 16384 }); s.opened = true; link.trace('open', `${ROM_BAUD} baud, ${info ? `usb ${hex(info.usbVendorId ?? 0)}:${hex(info.usbProductId ?? 0)}` : 'no usb info'}`); }
    catch (e) { if (link.signal?.aborted) throw new EspFlashError('aborted'); throw new EspFlashError(isBusy(e) ? 'busy' : 'open-failed', e?.message ?? String(e)); }
    link.attach();
  }

  progress('reset');
  const strategies = resetStrategies(info);
  let lastErr = null; let bootText = '';
  let synced = false;
  for (let attempt = 0; attempt < connectAttempts && !synced; attempt++) {
    link.relinks = 0;
    await link.drain(5);
    link.trace('reset', `strategy ${(attempt % strategies.length) + 1}/${strategies.length}, attempt ${attempt + 1}/${connectAttempts}`);
    s.resetStarted = true;
    await runPlan(strategies[attempt % strategies.length]);
    bootText = await link.drain(10);
    for (let i = 0; i < to.syncTries && !synced; i++) {
      try {
        link.trace('sync', `try ${i + 1}/${to.syncTries}`);
        await link.drain(2);
        await link.command(CMD.SYNC, concat(Uint8Array.from([0x07, 0x07, 0x12, 0x20]), new Uint8Array(32).fill(0x55)), 0, to.sync);
        for (let k = 0; k < 7; k++) if ((await link.readPacket(to.sync)) === null) break;
        synced = true;
      } catch (e) {
        if (!['timeout-response', 'command-failed'].includes(e.code)) throw e;
        lastErr = e;
        await sleep(50);
      }
    }
  }
  if (!synced) {
    const m = /boot:(0x[0-9a-fA-F]+)(.*waiting for download)?/s.exec(bootText);
    const hint = m ? (m[2] ? 'download mode detected but no sync reply (serial TX path down?)' : `wrong boot mode ${m[1]}`) : '';
    throw new EspFlashError('no-sync', [lastErr?.detail, hint].filter(Boolean).join('; '));
  }
  link.trace('sync', 'ok');
  progress('sync');

  let chip = null;
  let chipId = null;
  for (const len of [20, 12]) {
    try {
      const d = await link.check('get security info', CMD.GET_SECURITY_INFO, new Uint8Array(0), 0, len, to.default);
      chipId = len === 20 ? new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(12, true) : null;
      break;
    } catch (e) {
      if (!['command-failed', 'timeout-response'].includes(e.code)) throw e;
      if (/not supported/.test(e.detail)) { await sleep(200); await link.drain(5); }
    }
  }
  if (chipId !== null) chip = identifyChip({ chipId });
  let magic = null;
  if (!chip) {
    try { magic = await link.check('read target memory', CMD.READ_REG, u32(MAGIC_REG_ADDR), 0, 0, to.default); }
    catch (e) { if (!['command-failed', 'timeout-response'].includes(e.code)) throw e; }
    chip = identifyChip({ magic });
  }
  if (!chip) throw new EspFlashError('unsupported-chip', chipId !== null ? `chip id ${chipId}` : `magic ${magic === null ? 'unreadable' : hex(magic)}`);
  link.trace('chip', chip.name);
  progress('detect');
  return chip;
}

async function attachFlash(s, chipKey) {
  let value = 0;
  const addrs = spiPadRegisters(chipKey);
  if (addrs.length) {
    try {
      const regs = new Map();
      for (const a of addrs) regs.set(a, await readReg(s, a));
      value = spiAttachValue(chipKey, regs);
    } catch (e) {
      if (FATAL_CODES.includes(e?.code)) throw e;
      s.link.trace('spi_attach', `pads not readable (${e?.detail ?? e?.message ?? e}), using 0`);
    }
  }
  s.link.trace('spi_attach', hex(value));
  await s.link.check('configure SPI flash pins', CMD.SPI_ATTACH, u32(value, 0), 0, 0, s.to.default);
}

const FATAL_CODES = ['aborted', 'timeout', 'port-lost'];

const readReg = (s, addr) => s.link.check('read target memory', CMD.READ_REG, u32(addr), 0, 0, s.to.default);
const writeReg = (s, addr, value) => s.link.check('write target memory', CMD.WRITE_REG, u32(addr, value, 0xFFFFFFFF, 0), 0, 0, s.to.default);

async function readFlashId(s, chipKey) {
  const r = spiFlashRegs(chipKey);
  if (!r) return null;
  const USR_COMMAND = 0x80000000; const USR_MISO = 0x10000000; const CMD_USR = 1 << 18;
  const oldUsr = await readReg(s, r.usr);
  const oldUsr2 = await readReg(s, r.usr2);
  const oldMiso = await readReg(s, r.misoDlen);
  let failed = false;
  let raw = 0;
  try {
    await writeReg(s, r.misoDlen, 24 - 1);
    await writeReg(s, r.usr, USR_COMMAND | USR_MISO);
    await writeReg(s, r.usr2, (7 << 28) | r.rdid);
    await writeReg(s, r.w0, 0);
    await writeReg(s, r.cmd, CMD_USR);
    let done = false;
    for (let i = 0; i < 10 && !done; i++) done = ((await readReg(s, r.cmd)) & CMD_USR) === 0;
    if (!done) throw new EspFlashError('command-failed', 'SPI command did not complete in time');
    raw = await readReg(s, r.w0);
  } catch (e) { failed = true; throw e; } finally {
    try {
      await writeReg(s, r.usr, oldUsr);
      await writeReg(s, r.usr2, oldUsr2);
      await writeReg(s, r.misoDlen, oldMiso);
    } catch (e2) { if (!failed) throw e2; }
  }
  return raw & 0xFFFFFF;
}

async function collectInfo(s, chip, strict) {
  const regs = new Map();
  try {
    for (const addr of infoRegisters(chip.key) ?? []) regs.set(addr, await readReg(s, addr));
  } catch (e) {
    if (FATAL_CODES.includes(e?.code) || strict) throw e;
    s.link.trace('info', `registers not readable (${e?.detail ?? e?.message ?? e})`);
    return null;
  }
  let flashId = null;
  try { flashId = await readFlashId(s, chip.key); s.flashId = flashId; }
  catch (e) {
    if (FATAL_CODES.includes(e?.code)) throw e;
    s.link.trace('info', `flash id not readable (${e?.detail ?? e?.message ?? e})`);
  }
  return decodeChipInfo(chip.key, regs, { baud: ROM_BAUD, flashId });
}

async function leaveBootloader(s) {
  s.progress('reboot');
  s.link.trace('reset', 'leave bootloader');
  try { await s.runPlan(hardReset(s.jtag), false); }
  catch (e) { s.link.trace('error', `reset failed: ${e?.detail ?? e?.message ?? e}`); }
}

export async function readEspInfo({
  port, usbInfo, onProgress = () => {}, signal, totalMs = 60000,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h), sleep = defaultSleep, now = () => Date.now(),
  connectAttempts = T.connectAttempts, timeouts = {}, onTrace,
} = {}) {
  const s = createSession({ port, usbInfo, onProgress, signal, limit: totalMs, setTimer, clearTimer, sleep, now, timeouts, onTrace, connectAttempts });
  let result = null;
  let failure = null;
  try {
    const chip = await connectBootloader(s);
    await attachFlash(s, chip.key);
    s.progress('read');
    s.link.trace('info', 'read device data');
    const info = await collectInfo(s, chip, true);
    result = { chip: chip.name, info, trace: s.link.log };
  } catch (e) {
    annotate(s, e);
    failure = e;
  }
  if (s.resetStarted) await leaveBootloader(s);
  await closeSession(s);
  if (failure) throw failure;
  s.progress('done', 1, 1);
  return result;
}

async function restoreRomBaud(s) {
  const { port, link } = s;
  if (typeof port.setBaudRate === 'function') { await port.setBaudRate(ROM_BAUD); return; }
  await link.release();
  try { await port.close(); await s.sleep(50); await port.open({ baudRate: ROM_BAUD, bufferSize: 16384 }); }
  catch (e) { throw new EspFlashError('open-failed', e?.message ?? String(e)); }
  link.attach();
}

async function changeBaud(s, baudRate) {
  const { port, link, to, sleep } = s;
  try { await link.check('change baud rate', CMD.CHANGE_BAUDRATE, u32(baudRate, 0), 0, 0, to.default); }
  catch (e) { if (FATAL_CODES.includes(e?.code)) throw e; throw new EspFlashError('baud-failed', e.detail || e.message); }
  s.hostBaud = baudRate;
  try {
    if (typeof port.setBaudRate === 'function') {
      await port.setBaudRate(baudRate);
      link.trace('baud', `${baudRate} set on the open port`);
      await sleep(50);
      await link.drain(20);
    } else {
      await link.release();
      await port.close(); await sleep(50); await port.open({ baudRate, bufferSize: 16384 });
      link.attach();
      link.trace('baud', `${baudRate} by reopening the port`);
      await link.setSignals({ dtr: false, rts: false });
      await sleep(50);
      await link.drain(20);
    }
  } catch (e) { if (e instanceof EspFlashError && FATAL_CODES.includes(e.code)) throw e; throw new EspFlashError('baud-failed', e?.message ?? String(e)); }
  try { await link.check('read target memory', CMD.READ_REG, u32(MAGIC_REG_ADDR), 0, 0, to.default); }
  catch (e) { if (FATAL_CODES.includes(e?.code)) throw e; throw new EspFlashError('baud-failed', e.detail || e.message); }
}

const deflBlockTimeout = (to, blockLen, size, compSize) => Math.min(to.deflBlockMax, Math.max(to.default, to.writePerMb * (Math.min(size, blockLen * Math.max(16, 4 * (size / Math.max(1, compSize)))) / 1e6)));

export async function flashEsp({
  port, image, kind, address, usbInfo, onProgress = () => {}, signal, totalMs, baudRate = ROM_BAUD, flashSizeBytes, force = false, compress = 'auto', compressFn = deflateZlib,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h), sleep = defaultSleep, now = () => Date.now(),
  connectAttempts = T.connectAttempts, timeouts = {}, onTrace,
} = {}) {
  const target = resolveTarget({ image, kind, address });
  const limit = totalMs ?? 120000 + Math.ceil(image.length / 1e6) * 120000;
  const s = createSession({ port, usbInfo, onProgress, signal, limit, setTimer, clearTimer, sleep, now, timeouts, onTrace, connectAttempts });
  const { link, to, progress, runPlan } = s;
  const perMb = (msPerMb, size) => Math.max(to.default, msPerMb * (size / 1e6));
  const padded = image.length % 4 ? concat(image, new Uint8Array(4 - (image.length % 4)).fill(0xFF)) : image;
  const size = padded.length;

  const plan = { baud: baudRate, deflate: compress !== false };
  const fell = { baud: false, deflate: false, write: false };
  if (plan.baud !== ROM_BAUD && s.jtag) { link.trace('baud', 'USB-Serial/JTAG: staying at 115200 (the rate has no effect there)'); plan.baud = ROM_BAUD; }
  let packed = null;

  async function attempt() {
    s.deflStage = null; s.flashId = null;
    const chip = await connectBootloader(s);
    if (!force && target.kind) checkImageForChip(image, target.kind, chip);

    await attachFlash(s, chip.key);
    progress('attach');

    link.trace('info', 'read device data');
    const deviceInfo = await collectInfo(s, chip, false);

    const flashSize = flashSizeBytes || flashSizeFromId(s.flashId);
    if (flashSize) {
      link.trace('flash_size', `${flashSize} bytes${flashSizeBytes ? ' (given)' : ' (from flash id)'}`);
      if (target.address + image.length > flashSize) throw new EspFlashError('image-too-big', `image of ${image.length} bytes at ${hex(target.address)} does not fit into ${flashSize} bytes of flash`);
      await link.check('set SPI params', CMD.SPI_SET_PARAMS, u32(0, flashSize, 64 * 1024, 4096, 256, 0xFFFF), 0, 0, to.default);
    }

    if (plan.deflate && !packed) {
      try { packed = await compressFn(padded); } catch (e) { packed = null; link.trace('compress', `failed (${e?.message ?? e}); sending uncompressed`); }
      if (packed) link.trace('compress', `${size} -> ${packed.length} bytes`); else { plan.deflate = false; link.trace('compress', 'not available; sending uncompressed'); }
      link.checkLive();
    }

    if (plan.baud !== ROM_BAUD) { await changeBaud(s, plan.baud); progress('baud'); }

    const useDeflate = plan.deflate && packed;
    const extra = chip.beginExtra ? [0] : [];
    progress('erase');
    if (useDeflate) {
      const blocks = Math.ceil(packed.length / FLASH_WRITE_SIZE);
      const eraseSize = Math.ceil(size / FLASH_WRITE_SIZE) * FLASH_WRITE_SIZE;
      link.trace('flash_defl_begin', `${size} bytes as ${packed.length} compressed, ${blocks} blocks at ${hex(target.address)}`);
      s.flashBegun = true; s.deflStage = 'begin';
      await link.check('enter compressed flash mode', CMD.FLASH_DEFL_BEGIN, u32(eraseSize, blocks, FLASH_WRITE_SIZE, target.address, ...extra), 0, 0, perMb(to.erasePerMb, eraseSize));
      for (let seq = 0; seq < blocks; seq++) {
        s.deflStage = seq === 0 ? 'first' : null;
        const block = packed.subarray(seq * FLASH_WRITE_SIZE, (seq + 1) * FLASH_WRITE_SIZE);
        const payload = concat(u32(block.length, seq, 0, 0), block);
        const timeout = deflBlockTimeout(to, block.length, size, packed.length);
        for (let left = T.blockAttempts - 1; ; left--) {
          try { await link.check(`write compressed data to flash after seq ${seq}`, CMD.FLASH_DEFL_DATA, payload, checksum(block), 0, timeout); break; }
          catch (e) { if (!['command-failed', 'timeout-response'].includes(e.code) || !left) throw e; }
        }
        if (seq === 0 || seq === blocks - 1 || (seq + 1) % 64 === 0) link.trace('block', `${seq + 1}/${blocks}`);
        progress('write', seq === blocks - 1 ? size : Math.min(size, Math.floor(size * ((seq + 1) * FLASH_WRITE_SIZE) / packed.length)), size);
      }
    } else {
      const blocks = Math.ceil(size / FLASH_WRITE_SIZE);
      link.trace('flash_begin', `${size} bytes, ${blocks} blocks at ${hex(target.address)}`);
      s.flashBegun = true;
      await link.check('enter flash download mode', CMD.FLASH_BEGIN, u32(size, blocks, FLASH_WRITE_SIZE, target.address, ...extra), 0, 0, perMb(to.erasePerMb, size));
      for (let seq = 0; seq < blocks; seq++) {
        const raw = padded.subarray(seq * FLASH_WRITE_SIZE, (seq + 1) * FLASH_WRITE_SIZE);
        const block = raw.length < FLASH_WRITE_SIZE ? concat(raw, new Uint8Array(FLASH_WRITE_SIZE - raw.length).fill(0xFF)) : raw;
        const payload = concat(u32(block.length, seq, 0, 0), block);
        for (let left = T.blockAttempts - 1; ; left--) {
          try { await link.check(`write to target flash after seq ${seq}`, CMD.FLASH_DATA, payload, checksum(block), 0, to.default); break; }
          catch (e) { if (!['command-failed', 'timeout-response'].includes(e.code) || !left) throw e; }
        }
        if (seq === 0 || seq === blocks - 1 || (seq + 1) % 32 === 0) link.trace('block', `${seq + 1}/${blocks}`);
        progress('write', Math.min(size, (seq + 1) * FLASH_WRITE_SIZE), size);
      }
    }

    progress('verify');
    link.trace('md5', 'verify');
    const want = md5Hex(padded);
    const got = new TextDecoder().decode(await link.check('calculate md5sum', CMD.SPI_FLASH_MD5, u32(target.address, size, 0, 0), 0, 32, perMb(to.mdPerMb, size)));
    if (got !== want) {
      if (got === md5Hex(new Uint8Array(size).fill(0xFF))) throw new EspFlashError('flash-empty', 'the written flash region is empty');
      throw new EspFlashError('md5-mismatch', `file ${want}, flash ${got}`);
    }

    progress('reboot');
    link.trace('reset', 'leave bootloader');
    let rebooted = true;
    try { await runPlan(hardReset(s.jtag)); }
    catch (e) { rebooted = false; link.trace('error', `reset failed: ${e?.detail ?? e?.message ?? e}`); }
    progress('done', 1, 1);
    return { chip: chip.name, address: target.address, bytes: size, md5: want, info: deviceInfo, trace: link.log, compressed: Boolean(useDeflate), baudRate: plan.baud, rebooted };
  }

  const fallbackFor = (e) => {
    if (!(e instanceof EspFlashError) || FATAL_CODES.includes(e.code) || signal?.aborted) return null;
    if (e.code === 'baud-failed' && plan.baud !== ROM_BAUD && !fell.baud) { fell.baud = true; plan.baud = ROM_BAUD; return `baud rate ${hex(s.hostBaud ?? 0)} failed (${e.detail}); back to ${ROM_BAUD}`; }
    if (['command-failed', 'timeout-response'].includes(e.code) && s.deflStage && plan.deflate && packed && !fell.deflate) { fell.deflate = true; plan.deflate = false; return `compressed transfer failed at ${s.deflStage} (${e.detail}); uncompressed instead`; }
    if (['timeout-response', 'command-failed', 'md5-mismatch', 'flash-empty'].includes(e.code) && s.flashBegun && plan.baud !== ROM_BAUD && !fell.write) {
      fell.write = true; fell.baud = true; fell.deflate = true; plan.baud = ROM_BAUD; plan.deflate = false;
      return `write failed at the raised rate (${e.code}${e.detail ? `: ${e.detail}` : ''}); everything again at ${ROM_BAUD}, uncompressed`;
    }
    return null;
  };

  try {
    for (;;) {
      try { return await attempt(); }
      catch (e) {
        const why = fallbackFor(e);
        if (!why) throw e;
        link.trace('fallback', why);
        link.deadline = Math.max(link.deadline, now() + limit);
        if (s.hostBaud && s.hostBaud !== ROM_BAUD) { await restoreRomBaud(s); s.hostBaud = ROM_BAUD; }
      }
    }
  } catch (e) {
    annotate(s, e);
    if (s.resetStarted && !s.flashBegun && e?.code !== 'port-lost') await leaveBootloader(s);
    throw e;
  } finally {
    await closeSession(s);
  }
}
