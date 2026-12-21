import { serialText } from './knxip.js';
import { apduOfBytes, APDU_STD } from './apdu.js';
import { hexText } from './hex.js';
import { APCI_MEM_RESPONSE, APCI_PROP_RESPONSE, linkFrames } from './scan-frames.js';
import { PID_PROGMODE, PID_LOAD_STATE_CONTROL, PID_RUN_STATE_CONTROL, PROG_MODE_ADDRESS, RUN_ERROR_ADDRESS, COUPLER_MEMORY, COUPLER_MASKS, NO_PROPERTIES, BCU2, LOAD_STATES, RUN_STATES,
  progModeRead, parseProgramVersion, parseMemoryApplication } from './line-scan-masks.js';

const PID_OBJECT_TYPE = 1;
const OBJECT_TYPE_APPLICATION = 3;
const OBJECT_TYPE_ROUTER = 6;
const MAX_OBJECTS = 16;

export function createReadCache({ signal, holdMs }) {
  const sig = signal;
  const appObjects = new Map();
  const typeObjects = new Map();
  const searches = new Map();

  async function sharedTypeObject(key, run) {
    if (typeObjects.has(key)) return { index: typeObjects.get(key), gone: false, shared: true };
    const { r, shared } = await sharedRun(`t|${key}`, async () => { const x = await run(); if (!x.gone) typeObjects.set(key, x.index); return x; });
    return { ...r, shared };
  }
  async function sharedRun(tag, run) {
    const running = searches.get(tag);
    if (running) {
      const r = await waitFor(running, holdMs);
      if (r && !r.gone) return { r, shared: true };
    }
    const p = run().finally(() => { if (searches.get(tag) === p) searches.delete(tag); });
    if (!searches.has(tag)) searches.set(tag, p);
    return { r: await p, shared: false };
  }
  function waitFor(promise, ms) {
    return new Promise((resolve) => {
      const done = (v) => { clearTimeout(timer); sig.removeEventListener('abort', onAbort); resolve(v); };
      const onAbort = () => done(undefined);
      const timer = setTimeout(() => done(undefined), ms);
      sig.addEventListener('abort', onAbort, { once: true });
      promise.then(done, () => done(undefined));
    });
  }
  return { appObjects, typeObjects, sharedRun, sharedTypeObject };
}

export async function readDevice({ dev, conn, ask, cache, emit, options: { details, application, status, apdu, targets, inConnection } }) {
  const ia = dev.ia;
  const { appObjects, typeObjects, sharedRun, sharedTypeObject } = cache;
  if (apdu && (NO_PROPERTIES.has(dev.mask) || BCU2.has(dev.mask))) { dev.apduDevice = APDU_STD; dev.apduFixed = true; }
  if (!details || dev.mask === null || conn.closed) return;
  const memory = async (address, count) => {
    if (conn.closed) return null;
    const hi = address >> 8;
    const lo = address & 0xff;
    const r = await ask((seq) => linkFrames.memoryRead(ia, seq, address, count), (f, c) => (c.apci & 0x3c0) === APCI_MEM_RESPONSE && f.apdu[1] === hi && f.apdu[2] === lo);
    const n = r ? r.c.apci & 0x3f : 0;
    return n === count && r.f.apdu.length >= 3 + count ? r.f.apdu.subarray(3, 3 + count) : null;
  };
  const prop = async (pid, object = 0) => {
    if (conn.closed) return { data: null, gone: true };
    const r = await ask((seq) => linkFrames.propertyRead(ia, seq, object, pid), (f, c) => c.apci === APCI_PROP_RESPONSE && f.apdu[1] === object && f.apdu[2] === pid);
    if (!r) return { data: null, gone: true };
    return { data: (r.f.apdu[3] >> 4) > 0 ? r.f.apdu.subarray(5) : null, gone: false };
  };
  const searchObjectType = async (type) => {
    for (let object = 1; object < MAX_OBJECTS; object++) {
      const r = await prop(PID_OBJECT_TYPE, object);
      if (r.gone) return { index: null, gone: true };
      if (!r.data || r.data.length < 2) return { index: null, gone: false };
      if (((r.data[0] << 8) | r.data[1]) === type) return { index: object, gone: false };
    }
    return { index: null, gone: false };
  };
  let gone = false;
  let hit = false;
  let hitIndex = null;
  const tried = new Set();
  const appKey = () => `${dev.mask}|${dev.manufacturer}`;
  const readApp = async (object) => {
    tried.add(object);
    const r = await prop(13, object);
    if (r.gone) { gone = true; return false; }
    const app = parseProgramVersion(r.data);
    if (!app) return false;
    hit = true;
    hitIndex = object;
    if (application) dev.application = { ...app, source: 'property' };
    appObjects.set(appKey(), object);
    emit();
    return true;
  };
  const locateByVersion = async () => {
    const fallback = async () => {
      for (let object = 1; object < MAX_OBJECTS && !gone && !hit && !conn.closed; object++) {
        if (!tried.has(object)) await readApp(object);
      }
      return { index: hit ? hitIndex : null, gone };
    };
    const fb = await sharedRun(`f|${appKey()}`, fallback);
    if (fb.shared) {
      if (fb.r.index !== null && !tried.has(fb.r.index)) await readApp(fb.r.index);
      if (!hit && !gone && fb.r.index !== null && !conn.closed) await fallback();
    }
    if (!hit && !gone) appObjects.set(appKey(), null);
    return hit ? hitIndex : null;
  };
  let memApp;
  const readMemoryApp = async () => {
    if (memApp === undefined) {
      memApp = BCU2.has(dev.mask) ? parseMemoryApplication(await memory(0x0103, 5)) : parseMemoryApplication(await memory(0x0104, 4), { short: true });
    }
    return memApp;
  };
  const readStatus = async () => {
    let sys = null;
    for (const way of progModeRead(dev.mask)) {
      if (way === 'property') {
        const r = await prop(PID_PROGMODE);
        if (r.gone && conn.closed) return false;
        if (r.data?.length) { dev.progMode = !!(r.data[0] & 1); emit(); }
      } else {
        const b = await memory(PROG_MODE_ADDRESS, 1);
        if (b) { sys = b[0]; dev.progMode = !!(b[0] & 1); emit(); }
        if (conn.closed) return false;
      }
      if (dev.progMode !== null) break;
    }
    const fromMemory = async () => {
      if (sys === null) return true;
      dev.systemState = sys;
      const e = await memory(RUN_ERROR_ADDRESS, 1);
      if (e) dev.error = (e[0] & 0x3f) !== 0x3f;
      if (!conn.closed) {
        const app = await readMemoryApp();
        dev.memoryApp = app ? !app.empty : null;
        if (app && !app.empty && NO_PROPERTIES.has(dev.mask)) dev.manufacturer = app.manufacturer;
      }
      emit();
      return !conn.closed;
    };
    if (NO_PROPERTIES.has(dev.mask) || COUPLER_MEMORY.has(dev.mask)) return fromMemory();
    const loadAt = async (object) => {
      const load = await prop(PID_LOAD_STATE_CONTROL, object);
      if (load.gone && conn.closed) return false;
      if (load.data?.length && load.data[0] < LOAD_STATES.length) dev.loadState = load.data[0];
      return true;
    };
    if (COUPLER_MASKS.has(dev.mask)) {
      if (!(await loadAt(0))) return false;
      if (dev.loadState !== null) { dev.loadSource = 'device'; emit(); return true; }
      const routed = await sharedTypeObject(`router|${appKey()}`, () => searchObjectType(OBJECT_TYPE_ROUTER));
      if (routed.gone) return false;
      if (routed.index !== null) {
        if (!(await loadAt(routed.index))) return false;
        if (dev.loadState !== null) { dev.loadSource = 'router'; emit(); return true; }
      }
    }
    const typed = await sharedTypeObject(appKey(), () => searchObjectType(OBJECT_TYPE_APPLICATION));
    if (typed.gone) return false;
    let index = typed.index;
    if (index === null) {
      const known = appObjects.get(appKey());
      if (Number.isInteger(known) && known >= 1) index = known;
      else if (known !== null) index = await locateByVersion();
      if (conn.closed) return false;
    }
    if (index !== null) {
      const load = await prop(PID_LOAD_STATE_CONTROL, index);
      if (load.gone && conn.closed) return false;
      if (load.data?.length && load.data[0] < LOAD_STATES.length) { dev.loadState = load.data[0]; dev.loadSource = 'application'; }
      const run = await prop(PID_RUN_STATE_CONTROL, index);
      if (run.gone && conn.closed) return false;
      if (run.data?.length && run.data[0] < RUN_STATES.length) dev.runState = run.data[0];
      emit();
    }
    if (dev.loadState === null && dev.runState === null && BCU2.has(dev.mask)) return fromMemory();
    return true;
  };
  if (status && COUPLER_MEMORY.has(dev.mask) && !(await readStatus())) return;
  if (NO_PROPERTIES.has(dev.mask)) {
    if (status && !(await readStatus())) return;
    if (!application) return;
    const app = await readMemoryApp();
    if (app && !app.empty && dev.manufacturer === null) dev.manufacturer = app.manufacturer;
    if (app) { dev.application = { ...app, source: 'memory' }; emit(); }
    return;
  }
  const man = (await prop(12)).data;
  if (man && man.length >= 2) { dev.manufacturer = (man[0] << 8) | man[1]; emit(); }
  if (man) {
    const sn = (await prop(11)).data;
    if (sn && sn.length >= 6) dev.serial = serialText(sn);
  }
  if (apdu && man && !dev.apduFixed) { const r = await prop(56); dev.apduDevice = apduOfBytes(r.data); if (r.gone && conn.closed) return; emit(); }
  if (status && man && !COUPLER_MEMORY.has(dev.mask) && !(await readStatus())) return;
  if (!man || !application) return;
  const known = appObjects.get(appKey());
  if (Number.isInteger(known) && !tried.has(known)) await readApp(known);
  if (!dev.application && !gone && !tried.has(0)) await readApp(0);
  if (gone || conn.closed) return;
  const order = await prop(15);
  if (order.data?.length >= 10) { dev.orderInfo = hexText(order.data.subarray(0, 10)); emit(); }
  if (order.gone) return;
  const hw = await prop(78);
  if (hw.data?.length >= 6) { dev.hardwareType = hexText(hw.data.subarray(0, 6)); emit(); }
  if (hw.gone) return;
  if (!dev.application && appObjects.get(appKey()) !== null) {
    const typeSearch = () => searchObjectType(OBJECT_TYPE_APPLICATION);
    const search = await sharedTypeObject(appKey(), typeSearch);
    if (search.gone) gone = true;
    let typeIndex = search.index;
    if (typeIndex !== null && !tried.has(typeIndex)) await readApp(typeIndex);
    if (!dev.application && !gone && search.shared && typeIndex !== null && !conn.closed) {
      const own = await typeSearch();
      if (own.gone) gone = true;
      typeIndex = own.index;
      if (typeIndex !== null) typeObjects.set(appKey(), typeIndex);
      if (typeIndex !== null && !tried.has(typeIndex)) await readApp(typeIndex);
    }
    if (!dev.application && typeIndex === null && !gone) await locateByVersion();
    if (gone || conn.closed) return;
  }
  if (!dev.application && BCU2.has(dev.mask)) {
    const app = await readMemoryApp();
    if (app) { dev.application = { ...app, source: 'memory' }; emit(); }
  }
  if (inConnection && targets && !conn.closed) await inConnection({ ia, mask: dev.mask, prop, closed: () => conn.closed });
}
