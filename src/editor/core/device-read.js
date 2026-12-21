import { createDeviceSession, ProgModeError, isSecureError } from '../../shared/core/prog-mode.js';
import { NO_PROPERTIES } from '../../shared/core/line-scan.js';
import { createBlockSizer, effectiveApdu, wayCap, etsInterfaceApdu } from '../../shared/core/apdu.js';
import { discoverWayPath, readDeviceApdu } from '../../shared/core/apdu-discover.js';
import { memoryPlan, DeviceReadError, IMAGE_VERSION, OBJECT_TYPES, toHex } from '../../shared/core/reconstruct-memory.js';
import { dynamicReadSpot } from './dynamic-tables.js';
import { readDeviceApp, expectedApp, sameApp, appLabel } from '../../shared/core/device-app.js';

const PID_OBJECT_TYPE = 1;
const PID_LOAD_STATE_CONTROL = 5;
const PID_TABLE_REFERENCE = 7;
const MAX_OBJECTS = 16;
const PROP_HEAD = 5;
const MAX_TABLE_ENTRIES = 4096;
const BCU1_ASSOC_PTR = 0x0111;
function danglingEntries(assoc, n) {
  let used = 0;
  let bad = 0;
  for (let i = 0; i < assoc[0]; i++) {
    const tsap = assoc[1 + 2 * i];
    if (tsap === 0 || tsap >= 0xfd) continue;
    used++;
    if (tsap > n - 1) bad++;
  }
  return used >= 2 && bad * 2 > used;
}
const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
const u32 = (b) => ((b[0] * 0x1000000) + (b[1] << 16) + (b[2] << 8) + b[3]);

export async function readDeviceImage({ ia, link, model, timing = {}, progress = () => {}, signal = null, apdu: apduOption = null, params = true }) {
  const cache = apduOption?.cache ?? null;
  let session = createDeviceSession({ link, ia, timing, repeats: 1 });
  const check = () => { if (signal?.aborted) throw abortError(); };
  const conn = async (fn) => {
    check();
    try { return await fn(); } catch (e) {
      if (isSecureError(e)) throw new DeviceReadError(e.code, '', e.params ?? {});
      if (e instanceof ProgModeError) throw new DeviceReadError(e.code === 'closed' || e.code === 'blockTooLong' ? e.code : 'noReply');
      throw e;
    }
  };
  try {
    const path = apduOption ? await discoverWayPath({ link, ia, cache, timing, signal, ets: apduOption.ets ?? null, sourceKnown: apduOption.sourceKnown ?? null, segmentCouplers: apduOption.segmentCouplers ?? null, projectCouplers: apduOption.projectCouplers ?? null }) : null;
    await conn(() => session.open());
    const mask = await conn(() => session.deviceDescriptor());
    let apdu = null;
    if (path) {
      let own = cache?.get(`device:${ia}`);
      if (own === undefined) { own = await conn(() => readDeviceApdu(session, mask)); cache?.set(`device:${ia}`, own); }
      const eff = effectiveApdu({ interface: etsInterfaceApdu(path.interface, link.routing === true), device: own, couplers: path.couplers.filter((c) => c.ignored !== true), pathKnown: path.pathKnown, deviceFixed: NO_PROPERTIES.has(mask), maxWay: typeof apduOption.maxWay === 'function' ? apduOption.maxWay() : apduOption.maxWay });
      const learned = cache?.get(`learned:${ia}`);
      const used = Number.isInteger(learned) ? Math.min(eff.limit, learned) : eff.limit;
      apdu = { device: eff.device, interface: eff.interface, interfaceVia: path.interfaceVia, interfaceAddress: path.interfaceAddress, cap: wayCap(typeof apduOption.maxWay === 'function' ? apduOption.maxWay() : apduOption.maxWay), deviceFixed: NO_PROPERTIES.has(mask), way: eff.way, wayKnown: eff.wayKnown, limit: eff.limit, limiter: eff.limiter, probe: eff.probe, proven: false, used, adapted: used < eff.limit, pathKnown: path.pathKnown,
        couplers: path.couplers.map((c) => ({ address: c.address, apdu: c.apdu, reason: c.reason, ...(c.ignored === true && { ignored: true }), ...(c.source && { source: c.source }) })) };
      session.setMaxApdu(used);
    }
    const plan = memoryPlan(model, { mask, params });
    if (!plan.ok) throw new DeviceReadError(plan.code, '', plan.params);
    const image = { version: IMAGE_VERSION, style: plan.style, mask, appId: model.id, segments: [], tables: null, errors: [], bytes: 0, ...(plan.coupler && { tablesSkipped: true }) };
    const sizer = createBlockSizer({ apdu: apdu?.used, ext: plan.style === 'objects' && apduOption?.ext === true });

    let done = 0;
    let total = plan.bytes;
    const report = () => progress({ step: 'read', done, total, ...(apdu && { info: { apdu: { ...apdu } } }) });
    if (apdu) report();
    const readMem = (address, n, ext) => (ext ? session.readMemExt(address, n) : session.readMem(address, n));
    const reconnect = async () => {
      await session.close().catch(() => {});
      session = createDeviceSession({ link, ia, timing, maxApdu: sizer.apdu(), repeats: 1 });
      await conn(() => session.open());
    };
    async function readBlock(address, length, { count = true } = {}) {
      const out = new Uint8Array(length);
      for (let at = 0; at < length;) {
        const here = address + at;
        const { ext, n } = sizer.next(here, length - at);
        let data = null;
        let timedOut = null;
        try {
          data = await conn(() => readMem(here, n, ext));
        } catch (e) {
          if (!(e instanceof DeviceReadError) || (e.code !== 'noReply' && e.code !== 'closed') || !sizer.fail({ ext, n, address: here })) throw e;
          timedOut = e;
        }
        if (!timedOut && data && data.length >= n) {
          sizer.ok();
          if (apdu) apdu.proven = true;
          out.set(data.subarray(0, n), at);
          at += n;
          if (count) { done += n; image.bytes += n; report(); }
          continue;
        }
        if (!timedOut && !sizer.fail({ ext, n, address: here })) throw new DeviceReadError('noAccess', `0x${here.toString(16).toUpperCase()}`);
        session.setMaxApdu(sizer.apdu());
        if (apdu) { apdu.used = sizer.apdu(); apdu.adapted ||= sizer.shrunk(); apdu.proven = false; report(); }
        if (timedOut) await reconnect();
      }
      return out;
    }
    const prop = (pid, object) => conn(() => session.readProp(pid, object));

    {
      const appMemory = async (address, n) => {
        total += n;
        try { return await readBlock(address, n); } catch (e) { total -= n; throw e; }
      };
      let found = null;
      try {
        found = await readDeviceApp({ mask, appObject: plan.style === 'objects' ? plan.objects.application : null, prop, mem: appMemory });
      } catch (e) {
        if (!(e instanceof DeviceReadError) || e.code === 'closed') throw e;
        if (e.code === 'noReply') await reconnect();
      }
      if (found?.empty && mask === 0x2920) {
        const lsm = await prop(PID_LOAD_STATE_CONTROL, 0).catch(() => null);
        if (!lsm?.length || lsm[0] !== 1) throw new DeviceReadError('notLoaded');
        found = null;
      }
      if (found?.empty) throw new DeviceReadError('notLoaded');
      const expected = expectedApp(model.id);
      if (found && expected && !sameApp(found, expected)) throw new DeviceReadError('appMismatch', '', { found: appLabel(found), expected: appLabel(expected) });
      image.deviceApp = found ? { manufacturer: found.manufacturer, number: found.number, version: found.version, source: found.source, ...(found.object !== undefined && { object: found.object }), ...(found.short && { short: true }) } : null;
    }

    const refs = { address: null, association: null, segments: new Map() };
    const tablesLoaded = { address: false, association: false };
    if (plan.style === 'objects') {
      const typeOf = async (object) => { const d = await prop(PID_OBJECT_TYPE, object); return d && d.length >= 2 ? (d[0] << 8) | d[1] : null; };
      const tableRef = async (object) => {
        const d = await prop(PID_TABLE_REFERENCE, object);
        const base = d && d.length >= 4 ? u32(d) : null;
        return base === 0 ? null : base;
      };
      const loaded = async (object) => { const d = await prop(PID_LOAD_STATE_CONTROL, object); return !!d?.length && d[0] === 1; };
      const findObject = async (type, preferred) => {
        const own = await typeOf(preferred);
        if (own === type) return preferred;
        if (own === null && (await tableRef(preferred)) !== null) return preferred;
        for (let o = 1; o < MAX_OBJECTS; o++) if (o !== preferred && (await typeOf(o)) === type) return o;
        return null;
      };
      const appObjects = [...new Set(plan.segments.map((s) => s.object))];
      for (const o of appObjects.length ? appObjects : [plan.objects.application]) {
        if (!(await loaded(o))) throw new DeviceReadError('notLoaded');
      }
      for (const key of ['address', 'association']) {
        try {
          const object = await findObject(OBJECT_TYPES[key], plan.tables[key].object);
          if (object === null) throw new DeviceReadError('tableInvalid', key);
          if (!(await loaded(object))) throw new DeviceReadError('tableInvalid', key);
          tablesLoaded[key] = true;
          const base = await tableRef(object);
          if (base === null) throw new DeviceReadError('noTableRef', key);
          refs[key] = base;
        } catch (e) { if (!(e instanceof DeviceReadError)) throw e; image.errors.push({ part: 'tables', code: e.code, detail: e.detail }); }
      }
      for (const s of plan.segments) {
        try {
          const base = await tableRef(s.object);
          if (base === null) throw new DeviceReadError('noTableRef', s.id);
          refs.segments.set(s.id, base);
        } catch (e) { if (!(e instanceof DeviceReadError)) throw e; image.errors.push({ part: 'params', code: e.code, detail: e.detail }); }
      }
    } else if (plan.tables) {
      refs.address = plan.tables.address.base;
      refs.association = plan.tables.association.base;
      if (NO_PROPERTIES.has(mask)) {
        try {
          total += 1;
          const ptr = (await readBlock(BCU1_ASSOC_PTR, 1))[0];
          const at = 0x0100 + ptr;
          if (ptr !== 0xff && at > refs.address) refs.association = at;
        } catch (e) {
          if (!(e instanceof DeviceReadError) || (e.code !== 'noAccess' && e.code !== 'noReply')) throw e;
          total -= 1;
          if (e.code === 'noReply') await reconnect();
        }
      }
    }
    if (!plan.tables && !plan.coupler) image.errors.push({ part: 'tables', code: 'noTables', detail: '' });

    if (plan.tables && refs.address !== null && refs.association !== null) {
      try {
        const objects = plan.style === 'objects';
        const hl = objects ? 2 : 1;
        const countOf = (b) => (objects ? (b[0] << 8) | b[1] : b[0]);
        const join = (head, rest) => { const out = new Uint8Array(head.length + rest.length); out.set(head, 0); out.set(rest, head.length); return out; };
        total += hl;
        const ahead = await readBlock(refs.address, hl);
        const n = countOf(ahead);
        const maxA = plan.tables.address.max;
        if (n > MAX_TABLE_ENTRIES || (maxA > 0 && n > maxA + 1)) throw new DeviceReadError('tableInvalid', 'address');
        total += 2 * n;
        const addr = join(ahead, n ? await readBlock(refs.address + hl, 2 * n) : new Uint8Array(0));
        const readAssoc = async (base, maxC) => {
          total += hl;
          const chead = await readBlock(base, hl);
          const m = countOf(chead);
          if (m > MAX_TABLE_ENTRIES || (maxC > 0 && m > maxC)) throw new DeviceReadError('tableInvalid', 'association');
          let format = 1;
          let assoc;
          if (!objects) {
            total += 2 * m;
            assoc = join(chead, m ? await readBlock(base + hl, 2 * m) : new Uint8Array(0));
          } else {
            total += 4 * m;
            const mark = { done, bytes: image.bytes };
            try {
              assoc = join(chead, m ? await readBlock(base + hl, 4 * m) : new Uint8Array(0));
            } catch (e) {
              if (!(e instanceof DeviceReadError) || e.code !== 'noAccess') throw e;
              format = 0;
              total -= 2 * m;
              done = mark.done;
              image.bytes = mark.bytes;
              assoc = join(chead, await readBlock(base + hl, 2 * m));
            }
          }
          return { assoc, format };
        };
        const dyn = objects ? null : dynamicReadSpot(model, mask, plan.tables.association, refs.address, hl + 2 * n);
        let got;
        if (dyn) {
          let bad = null;
          try { got = await readAssoc(dyn.start, dyn.max); } catch (e) { if (!(e instanceof DeviceReadError) || e.code !== 'tableInvalid') throw e; bad = e; }
          if (bad || danglingEntries(got.assoc, n)) {
            try {
              const alt = await readAssoc(refs.association, plan.tables.association.max);
              if (alt.assoc[0] > 0 && !danglingEntries(alt.assoc, n)) { got = alt; bad = null; }
            } catch (e) { if (!(e instanceof DeviceReadError) || (e.code !== 'tableInvalid' && e.code !== 'noAccess')) throw e; }
            if (bad) throw bad;
          }
        } else got = await readAssoc(refs.association, plan.tables.association.max);
        const { assoc, format } = got;
        image.tables = { address: { hex: toHex(addr) }, association: { hex: toHex(assoc), format } };
      } catch (e) {
        if (!(e instanceof DeviceReadError)) throw e;
        image.errors.push({ part: 'tables', code: e.code, detail: e.detail });
      }
    }

    for (const s of plan.segments) {
      const base = plan.style === 'objects' ? refs.segments.get(s.id) : s.address;
      if (base === null || base === undefined) continue;
      try {
        const data = new Uint8Array(s.size);
        for (const [from, to] of s.ranges) data.set(await readBlock(base + from, to - from), from);
        image.segments.push({ id: s.id, size: s.size, data: toHex(data), ranges: s.ranges });
      } catch (e) {
        if (!(e instanceof DeviceReadError)) throw e;
        image.errors.push({ part: 'params', code: e.code, detail: `${s.id}${e.detail ? ` ${e.detail}` : ''}` });
      }
    }
    for (const s of plan.skipped) image.errors.push({ part: 'params', code: s.code, detail: s.id });

    if (plan.properties.length) {
      const objectOfType = new Map();
      const typeAt = new Map();
      const findType = async (type, occurrence = 0) => {
        const key = `${type}.${occurrence}`;
        if (objectOfType.has(key)) return objectOfType.get(key);
        let found = null;
        let seen = 0;
        for (let o = 0; o < MAX_OBJECTS && found === null; o++) {
          if (!typeAt.has(o)) {
            let t = null;
            try {
              const d = await prop(PID_OBJECT_TYPE, o);
              if (d && d.length >= 2) t = (d[0] << 8) | d[1];
            } catch (e) {
              if (!(e instanceof DeviceReadError) || e.code !== 'noReply') throw e;
              await reconnect();
            }
            typeAt.set(o, t);
          }
          if (typeAt.get(o) === type && seen++ === occurrence) found = o;
        }
        objectOfType.set(key, found);
        return found;
      };
      for (const u of plan.properties) {
        let got = 0;
        try {
          const object = u.objType !== undefined ? await findType(u.objType, u.occurrence ?? 0) : u.objIndex;
          if (object === null) throw new DeviceReadError('noObject', u.key);
          const head = await conn(() => session.readPropRange(u.pid, object, 0, 1));
          if (!head || head.data.length < 2) throw new DeviceReadError('noProperty', u.key);
          const elements = (head.data[0] << 8) | head.data[1];
          const chunks = [];
          let size = 0;
          let at = 1;
          let want = 1;
          while (got < u.bytes && at <= elements) {
            const r = await conn(() => session.readPropRange(u.pid, object, at, Math.min(want, elements - at + 1)));
            if (!r || r.count < 1 || r.data.length < r.count) {
              if (want > 1) { want = 1; continue; }
              throw new DeviceReadError('noAccess', u.key);
            }
            size = Math.floor(r.data.length / r.count);
            chunks.push(r.data.subarray(0, r.count * size));
            const counted = Math.min(r.count * size, Math.max(0, u.bytes - got));
            got += r.count * size;
            at += r.count;
            want = Math.max(1, Math.min(15, Math.floor((sizer.apdu() - PROP_HEAD) / size)));
            done += counted;
            image.bytes += counted;
            report();
          }
          const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
          let pos = 0;
          for (const c of chunks) { all.set(c, pos); pos += c.length; }
          (image.properties ??= []).push({ key: u.key, pid: u.pid, index: object, data: toHex(all.subarray(0, u.bytes)), elements });
          total -= Math.max(0, u.bytes - got);
          report();
        } catch (e) {
          if (!(e instanceof DeviceReadError)) throw e;
          total -= Math.max(0, u.bytes - got);
          image.errors.push({ part: 'params', code: e.code, detail: u.key });
          if (e.code === 'noReply') await reconnect();
        }
      }
    }

    if (!image.segments.length && !image.tables && !image.properties?.length) {
      const first = image.errors.find((x) => x.code !== 'noTables' && x.code !== 'noAddress') ?? image.errors[0];
      throw new DeviceReadError(first?.code ?? 'noApplication', first?.detail ?? '');
    }
    if (apdu) {
      apdu.used = sizer.apdu();
      apdu.adapted ||= sizer.shrunk();
      image.apdu = apdu;
      if (sizer.confirmed() || (apdu.probe && sizer.proven())) cache?.set(`learned:${ia}`, sizer.apdu());
    }
    image.bus = { responded: true, conflict: session.hasConflict?.() === true, tablesLoaded: tablesLoaded.address && tablesLoaded.association };
    return image;
  } finally {
    await session.close().catch(() => {});
  }
}
