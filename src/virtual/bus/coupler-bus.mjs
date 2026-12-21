import { parseLData, classify } from '../bridge/editor-core.mjs';
import { decide, hopsOf, isSbcService, ipSbcToIp, ipSbcToTp, isSystemBroadcastCemi } from '../device/routing.mjs';
import { rfOf, withRf, stripRf, sameAddr, DOA_VOID } from './rf-frame.mjs';
import { senderKey } from '../device/rf-link.mjs';

export const rfTpLength = (l) => 4 + 1 + l;
export const RF_TP_STANDARD_MAX = 20;

export function createBridge(dev, { primary, secondary, recordMax = Infinity }) {
  if (!dev.couplerCore) throw new TypeError('createBridge: Koppler-Dummy erwartet (Profil family „coupler“)');
  const lines = { main: primary, sub: secondary };
  const ports = { main: null, sub: null };
  const peerSide = new Map();
  let lastSide = 'sub';
  const forwarded = [];
  const other = (s) => (s === 'main' ? 'sub' : 'main');

  dev.port = {
    emit(cemi, o) {
      const f = parseLData(cemi);
      const rfSide = o?.side === 'rf' ? (mediumOf('sub') === 'RF' ? 'sub' : mediumOf('main') === 'RF' ? 'main' : null) : null;
      const side = rfSide ?? (f && !(f.group && f.dst === 0) ? peerSide.get(f.dst) ?? lastSide : lastSide);
      ports[side]?.emit(cemi);
    },
  };

  const mediumOf = (s) => (lines[s].medium === 'RF' ? 'RF' : 'TP');
  Object.assign(dev.couplerCore.media, { main: mediumOf('main'), sub: mediumOf('sub') });
  const ipSide = typeof dev.routingDomain === 'function' && dev.switches?.primary !== 'tp' ? 'main' : null;
  const readdress = (cemi, src, dst) => { const b = Uint8Array.from(cemi); const o = 2 + b[1]; b[o + 2] = src >> 8; b[o + 3] = src & 0xff; b[o + 4] = dst >> 8; b[o + 5] = dst & 0xff; return b; };
  function forward(side, cemi, d, xl = null) {
    const to = other(side);
    const rfToTp = mediumOf(side) === 'RF' && mediumOf(to) !== 'RF';
    let fwd = rfToTp ? stripRf(cemi) : Uint8Array.from(cemi);
    const o = 2 + fwd[1];
    if (rfToTp) { if (rfTpLength(fwd[o + 6]) <= RF_TP_STANDARD_MAX) fwd[o] |= 0x80; else fwd[o] &= 0x7f; }
    fwd[0] = 0x11;
    fwd[o + 1] = (fwd[o + 1] & 0x8f) | (d.hops << 4);
    if (d.sb === 0) fwd[o] &= ~0x10; else if (d.sb === 1) fwd[o] |= 0x10;
    if (mediumOf(to) === 'RF') {
      const system = d.rfMode === 'system';
      if (xl) { fwd[o + 4] = xl.ga >> 8; fwd[o + 5] = xl.ga & 0xff; }
      const addr = xl ? xl.serial : (system ? dev.rf?.serial() : dev.rf?.doa()) ?? DOA_VOID;
      const aet = system || xl ? 0 : 1;
      const key = senderKey({ aet, addr }, parseLData(fwd)?.src ?? 0);
      fwd = withRf(fwd, { routeLast: d.routeLast !== false, addr, aet, lfn: lines[to].nextLfn ? lines[to].nextLfn(key) : 0 });
    }
    const f = parseLData(fwd);
    forwarded.push({ from: side, src: f.src, dst: f.dst, group: f.group, hops: d.hops, ...(mediumOf(to) === 'RF' ? { routeLast: true, aet: d.rfMode === 'system' || xl ? 0 : 1 } : {}) });
    if (forwarded.length > recordMax) forwarded.splice(0, forwarded.length - recordMax);
    const ipSystem = to === ipSide && d.sb === 0;
    setImmediate(() => lines[to].inject(fwd, ipSystem ? { by: dev, system: true } : to === ipSide ? { by: dev, domain: dev.routingDomain() } : { by: dev }));
  }

  function route(side, cemi, f, rf, sbc, system) {
    const info = { ...dev.couplerCore.routeInfo(), media: { main: mediumOf('main'), sub: mediumOf('sub') } };
    const bc = f.group && f.dst === 0;
    const ipSystem = !!ipSide && side === ipSide && bc && (system ?? isSystemBroadcastCemi(cemi));
    const apci = bc && ipSide ? classify(f).apci : null;
    const ipSbcMatch = !!ipSide && bc && (side === ipSide ? ipSbcToTp(apci, f.apdu) : ipSbcToIp(apci, f.apdu));
    const extended = rf ? rfTpLength(f.apdu?.length ?? 0) > RF_TP_STANDARD_MAX : f.extended;
    const d = decide({ ...info, ipSide, ipSbc: !!ipSide && !!dev.couplerCore.ipSbc?.() }, { src: f.src, dst: f.dst, group: f.group, hops: hopsOf(cemi), extended, apduLength: f.apdu?.length, routeLast: !!rf?.routeLast, sbc, ipSystem, ipSbcMatch }, side);
    return { info, d };
  }

  function wants(side, cemi, { domain, system } = {}) {
    const f = parseLData(cemi);
    if (!f || !dev.powered || dev.faults.silent) return false;
    if (side === ipSide && domain !== undefined && dev.routingDomain() !== domain) return false;
    if (f.group && f.dst === 0) return true;
    if (!f.group && f.dst === dev.ia) return !dev.offline;
    if (mediumOf(side) === 'RF') return true;
    const sbc = false;
    return !!route(side, cemi, f, null, sbc, system).d.forward;
  }

  function receive(side, cemi, emitted, domain, system) {
    let f = parseLData(cemi);
    if (!f || !dev.powered || dev.faults.silent) return false;
    if (side === ipSide && domain !== undefined && dev.routingDomain() !== domain) return false;
    const own = dev.ia;
    if (emitted && f.src === own) return false;
    const rf = mediumOf(side) === 'RF' ? rfOf(cemi) : null;
    const sbc = f.group && f.dst === 0 && isSbcService(classify(f).apci, f.apdu);
    if (rf) {
      if (rf.aet === 0 && !f.group) return false;
      if (rf.aet === 1 && !sameAddr(rf.addr, dev.rf?.doa() ?? DOA_VOID)) return false;
    }
    let handled = false;
    const toMe = !f.group && f.dst === own;
    if (!emitted && !dev.offline && (toMe || (f.group && f.dst === 0))) {
      peerSide.set(f.src, side);
      lastSide = side;
      dev.couplerCore.rxSide = side;
      handled = dev.receive(cemi);
    }
    if (toMe) return handled;
    const tr = dev.rfTranslate;
    let xl = null;
    if (tr && f.group && f.dst !== 0) {
      if (rf && rf.aet === 0 && !rf.routeLast && mediumOf(other(side)) !== 'RF') {
        const t = tr.rfToTp({ serial: rf.addr, ga: f.dst, couplerIa: own });
        if (!t) return handled;
        cemi = readdress(cemi, t.src, t.dst);
        f = parseLData(cemi);
      } else if (!rf && mediumOf(other(side)) === 'RF' && tr.inRange(f.dst)) {
        xl = tr.tpToRf(f.dst);
        if (!xl) return handled;
      }
    }
    const { info, d } = route(side, cemi, f, rf, sbc, system);
    if (!d.ack) return handled;
    let out = cemi;
    if (d.forward && f.group && f.dst !== 0 && info.proxy?.group) {
      const t = info.proxy.group({ cemi, f, from: side });
      if (t?.block) return true;
      if (t?.cemi) out = t.cemi;
    }
    if (d.forward) forward(side, out, d, xl);
    return true;
  }

  const adapter = (side) => {
    const a = Object.create(dev, {
      root: { value: dev }, gateway: { value: true }, side: { value: side },
      attach: { value: (port) => { ports[side] = port; return a; } },
      receive: { value: (cemi, { emitted = false, domain, system } = {}) => receive(side, cemi, emitted, domain, system) },
      wants: { value: (cemi, meta) => wants(side, cemi, meta) },
    });
    return a;
  };
  const adapters = { main: adapter('main'), sub: adapter('sub') };
  primary.add(adapters.main);
  secondary.add(adapters.sub);
  return { dev, lines, adapters, forwarded, primary, secondary };
}
