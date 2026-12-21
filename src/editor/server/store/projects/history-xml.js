
import { ATTR_ORDER } from '../../../../shared/core/knxproj-write.js';
import { flatString } from '../../../../shared/core/detach.js';

export const DEVICE_RUNTIME = ['CheckSums', 'LoadedImage', 'LastDownload', 'DownloadCounter', 'LastUsedAPDULength', 'ReadMaxAPDULength', 'ReadMaxRoutingAPDULength'];
export const LOADED_FLAGS = ['ApplicationProgramLoaded', 'CommunicationPartLoaded', 'IndividualAddressLoaded', 'MediumConfigLoaded', 'ParametersLoaded'];
export const SECURITY_RUNTIME = ['LoadedIPRoutingBackboneKey', 'LoadedDeviceAuthenticationCodeHash', 'LoadedDeviceManagementPasswordHash', 'LoadedToolKey', 'LoadedMasterSalt',
  'SequenceNumber', 'SequenceNumberTimestamp'];
const SERIAL = 'SerialNumber';
const NORM_DEVICE = [...DEVICE_RUNTIME, ...LOADED_FLAGS, SERIAL, 'LastModified'];

const ATTRS = '(?:[^>"\']|"[^"]*"|\'[^\']*\')*';
const instRe = () => new RegExp(`<DeviceInstance\\b${ATTRS}>`, 'g');
const secRe = () => new RegExp(`<Security\\b${ATTRS}>`, 'g');
const ipRe = () => new RegExp(`<IPConfig\\b${ATTRS}>`, 'g');
const BOM_RE = /^(?:ï»¿)+/;
const PI_LM_RE = /(<ProjectInformation\b[^>]*?) LastModified="[^"]*"/;
const ADDIN_ATTRS = '(?:[^>"\'/]|/(?!>)|"[^"]*"|\'[^\']*\')*';
const ADDIN_BLOCK_RE = new RegExp(`\\s*<AddinData\\b${ADDIN_ATTRS}(?:/>|>(?:\\s*<AddinData\\b${ADDIN_ATTRS}(?:/>|>\\s*</AddinData>))*\\s*</AddinData>)`);

export const isInstallationFile = (name) => /(?:^|\/)\d+\.xml$/.test(name);
export const toText = (buf) => (buf ? buf.toString('latin1') : null);
export const toBytes = (text) => (text === null || text === undefined ? null : Buffer.from(text, 'latin1'));

const getAttr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const stripAttrs = (tag, names) => {
  let t = tag;
  for (const n of names) t = t.replace(new RegExp(`\\s${n}="[^"]*"`), '');
  return t;
};
function setAttrs(tag, edits, kind) {
  let t = tag;
  const order = ATTR_ORDER[kind] ?? [];
  for (const [name, value] of edits) {
    const rx = new RegExp(`(\\s)${name}="[^"]*"`);
    if (rx.test(t)) { t = value === null ? t.replace(rx, '') : t.replace(rx, (m, sp) => `${sp}${name}="${value}"`); continue; }
    if (value === null) continue;
    let prev = null;
    for (let i = order.indexOf(name) - 1; i >= 0; i--) { if (new RegExp(`\\s${order[i]}="`).test(t)) { prev = order[i]; break; } }
    if (prev) t = t.replace(new RegExp(`(\\s${prev}="[^"]*")`), (m) => `${m} ${name}="${value}"`);
    else t = t.replace(/(\s*\/?>)$/, (m) => ` ${name}="${value}"${m}`);
  }
  return t;
}

export function normText(text, installation) {
  let t = text.replace(BOM_RE, '');
  if (installation) {
    t = t.replace(instRe(), (tag) => stripAttrs(tag, NORM_DEVICE).replace(/\s+\/>$/, '/>'));
    t = t.replace(secRe(), (tag) => stripAttrs(tag, SECURITY_RUNTIME));
    t = t.replace(/<Security\s*\/>/g, '');
    t = t.replace(ipRe(), (tag) => (assignedIp(tag) ? stripAttrs(tag, ['IPAddress']) : tag));
    t = t.replace(/<IPConfig(?:\s+Assign="Auto")?\s*\/>/g, '');
    t = t.replace(new RegExp(`(<DeviceInstance\\b${ATTRS})><\\/DeviceInstance>`, 'g'), (m, open) => `${open.replace(/\s+$/, '')}/>`);
  } else t = t.replace(PI_LM_RE, '$1').replace(ADDIN_BLOCK_RE, '');
  return t.replace(/>\s+</g, '><').trim();
}

export function sameNorm(a, b, installation) {
  if (a === b) return true;
  if (!installation && a.replace(PI_LM_RE, '$1') === b.replace(PI_LM_RE, '$1')) return true;
  return normText(a, installation) === normText(b, installation);
}

export function makeMemo() {
  const bufs = [];
  const texts = [];
  const entry = (text) => {
    let x = texts.find((y) => y.text === text);
    if (!x) { x = { text, inst: null, addr: null }; texts.push(x); }
    return x;
  };
  return {
    text(buf) {
      if (!buf) return null;
      let x = bufs.find((y) => y.buf === buf);
      if (x) return x.text;
      x = bufs.find((y) => y.buf.length === buf.length && y.buf.equals(buf));
      const text = x ? x.text : toText(buf);
      bufs.push({ buf, text });
      return text;
    },
    inst(text) { const x = entry(text); return (x.inst ??= instancesOf(text)); },
    addr(text) { const x = entry(text); return (x.addr ??= addressMap(text)); },
  };
}

export function carryAddinData(target, current) {
  const block = ADDIN_BLOCK_RE.exec(current)?.[0] ?? '';
  if (ADDIN_BLOCK_RE.test(target)) return target.replace(ADDIN_BLOCK_RE, () => block);
  return block ? target.replace(/\s*<\/Project>/, (end) => block + end) : target;
}

export function instancesOf(text) {
  const out = new Map();
  for (const m of text.matchAll(instRe())) {
    const id = getAttr(m[0], 'Id');
    if (!id) continue;
    const tagEnd = m.index + m[0].length;
    let end = tagEnd;
    if (!m[0].endsWith('/>')) {
      const close = text.indexOf('</DeviceInstance>', tagEnd);
      end = close < 0 ? text.length : close + '</DeviceInstance>'.length;
    }
    out.set(id, { tagStart: m.index, tagEnd, end });
  }
  return out;
}
const securityIn = (text, inst) => {
  const slice = text.slice(inst.tagEnd, inst.end);
  const m = secRe().exec(slice);
  return m ? { start: inst.tagEnd + m.index, end: inst.tagEnd + m.index + m[0].length, tag: m[0] } : null;
};
const sameInstance = (textA, a, textB, b) => sameNorm(textA.slice(a.tagStart, a.end), textB.slice(b.tagStart, b.end), true);
const assignedIp = (tag) => getAttr(tag, 'Assign') !== 'Fixed';
const ipConfigIn = (text, inst) => {
  const slice = text.slice(inst.tagEnd, inst.end);
  const m = ipRe().exec(slice);
  return m ? { start: inst.tagEnd + m.index, end: inst.tagEnd + m.index + m[0].length, tag: m[0] } : null;
};

const flagOn = (v) => v === 'true' || v === '1';
const groupsReset = (beforeText, i, afterText, j) => flagReset('CommunicationPartLoaded', beforeText, i, afterText, j);
function flagReset(name, beforeText, i, afterText, j) {
  return flagOn(getAttr(beforeText.slice(i.tagStart, i.tagEnd), name)) && !flagOn(getAttr(afterText.slice(j.tagStart, j.tagEnd), name));
}

export function detachIds(ids, params) {
  const own = new Set([...ids].map(flatString));
  own.params = new Set([...params].map(flatString));
  return own;
}
export function changedInstances(beforeText, afterText, paramIds = null, memo = makeMemo()) {
  const b = memo.inst(beforeText);
  const a = memo.inst(afterText);
  const out = new Set();
  const mb = memo.addr(beforeText);
  const ma = memo.addr(afterText);
  for (const [id, i] of b) {
    const j = a.get(id);
    if (!j || !sameInstance(beforeText, i, afterText, j) || addressOf(beforeText, i, mb) !== addressOf(afterText, j, ma) || groupsReset(beforeText, i, afterText, j)) {
      out.add(id);
      if (paramIds && j && partsChanged(beforeText, i, afterText, j, [mb, ma]).has('parameters')) paramIds.add(id);
    }
  }
  for (const id of a.keys()) if (!b.has(id)) out.add(id);
  return out;
}

const rangeOf = (text, inst, name) => {
  const m = new RegExp(`<${name}\\b${ATTRS}(?:/>|>[\\s\\S]*?</${name}>)`).exec(text.slice(inst.tagEnd, inst.end));
  return m ? m[0] : '';
};
const TOPO_RE = new RegExp(`<(\\/?)(Area|Line|Segment|UnassignedDevices|DeviceInstance)\\b(${ATTRS})>`, 'g');
export function addressMap(text) {
  const out = new Map();
  let area = null;
  let line = null;
  let segment = null;
  let unassigned = false;
  for (const m of text.matchAll(TOPO_RE)) {
    const closing = m[1] === '/';
    const selfClosing = m[3].endsWith('/');
    const tag = `<${m[2]}${m[3]}>`;
    switch (m[2]) {
      case 'Area': area = closing ? null : getAttr(tag, 'Address') ?? ''; line = null; segment = null; break;
      case 'Line': line = closing ? null : getAttr(tag, 'Address') ?? ''; segment = null; break;
      case 'Segment': segment = closing || selfClosing ? null : getAttr(tag, 'Id') ?? ''; break;
      case 'UnassignedDevices': unassigned = !closing && !selfClosing; break;
      default:
        if (!closing) out.set(m.index, unassigned ? null : `${area}.${line}.${getAttr(tag, 'Address')}.${segment ?? ''}`);
    }
  }
  return out;
}
const addressOf = (text, inst, map) => (map ?? addressMap(text)).get(inst.tagStart) ?? null;
const COM_NO_BUS = ['Text', 'FunctionText', 'Description', 'DatapointType', 'ChannelId'];
const COM_BARE = new Set(['Id', 'RefId', 'Puid']);
function comBusPart(range) {
  const bare = (tag) => [...tag.matchAll(/\s([\w:.-]+)="/g)].every((x) => COM_BARE.has(x[1]));
  const clean = range.replace(/<ComObjectInstanceRef\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, (tag) => stripAttrs(tag, COM_NO_BUS));
  return clean
    .replace(/<ComObjectInstanceRef\b(?:[^>"']|"[^"]*"|'[^']*')*\/>/g, (m) => (bare(m) ? '' : m))
    .replace(/<ComObjectInstanceRef\b(?:[^>"']|"[^"]*"|'[^']*')*>\s*<\/ComObjectInstanceRef>/g, (m) => (bare(m) ? '' : m));
}
export function partsChanged(textA, instA, textB, instB, addrs = null) {
  const out = new Set();
  if (!instA || !instB) return new Set(['address', 'application', 'parameters', 'groups', 'config']);
  const tagA = textA.slice(instA.tagStart, instA.tagEnd);
  const tagB = textB.slice(instB.tagStart, instB.tagEnd);
  if (addressOf(textA, instA, addrs?.[0]) !== addressOf(textB, instB, addrs?.[1])) out.add('address');
  if (getAttr(tagA, 'ProductRefId') !== getAttr(tagB, 'ProductRefId') || getAttr(tagA, 'Hardware2ProgramRefId') !== getAttr(tagB, 'Hardware2ProgramRefId')) for (const k of ['application', 'parameters', 'groups']) out.add(k);
  const raw = (names, text, inst) => names.map((n) => rangeOf(text, inst, n)).join('');
  const differs = (rawA, rawB, prep = (x) => x) => rawA !== rawB && normText(prep(rawA), true) !== normText(prep(rawB), true);
  const pir = ['ParameterInstanceRefs'];
  if (differs(raw(pir, textA, instA), raw(pir, textB, instB))) out.add('parameters');
  if (differs(rangeOf(textA, instA, 'ComObjectInstanceRefs'), rangeOf(textB, instB, 'ComObjectInstanceRefs'), comBusPart)) out.add('groups');
  const cfg = ['Security', 'IPConfig', 'BusInterfaces', 'RfFastAckSlots'];
  if (differs(raw(cfg, textA, instA), raw(cfg, textB, instB))) out.add('config');
  return out;
}
const PIR_RE = new RegExp(`<ParameterInstanceRef\\b${ATTRS}(?:/>|>[\\s\\S]*?</ParameterInstanceRef>)`, 'g');
function changedParamRefs(textA, instA, textB, instB) {
  const read = (text, inst) => {
    const out = new Map();
    for (const [x] of rangeOf(text, inst, 'ParameterInstanceRefs').matchAll(PIR_RE)) { const ref = getAttr(x, 'RefId') ?? ''; out.set(ref, (out.get(ref) ?? '') + x); }
    return out;
  };
  const a = read(textA, instA);
  const b = read(textB, instB);
  return [...new Set([...a.keys(), ...b.keys()])].filter((r) => a.get(r) !== b.get(r));
}
const FLAG_PART = { ApplicationProgramLoaded: 'application', CommunicationPartLoaded: 'groups', IndividualAddressLoaded: 'address', MediumConfigLoaded: 'config', ParametersLoaded: 'parameters' };

export function carryRuntime({ target, current, expected, before, after, restoreFlags = false, quietParams = null, track = null, memo = makeMemo(), ohneAbkuerzung = false }) {
  const T = memo.inst(target);
  const C = memo.inst(current);
  const E = memo.inst(expected);
  const B = memo.inst(before);
  const A = memo.inst(after);
  const edits = [];
  const addrT = memo.addr(target);
  const addrE = memo.addr(expected);
  for (const [id, t] of T) {
    const c = C.get(id);
    if (!c) continue;
    const e = E.get(id);
    const tagT = target.slice(t.tagStart, t.tagEnd);
    const tagC = current.slice(c.tagStart, c.tagEnd);
    const b = B.get(id);
    const a = A.get(id);
    if (!ohneAbkuerzung && e && target.slice(t.tagStart, t.end) === current.slice(c.tagStart, c.end) && target.slice(t.tagStart, t.end) === expected.slice(e.tagStart, e.end)
      && addressOf(target, t, addrT) === addressOf(expected, e, addrE) && !(b && a && groupsReset(before, b, after, a))) {
      if (track) { const grp = flagOn(getAttr(tagC, 'CommunicationPartLoaded')); track(id, grp, grp, () => []); }
      continue;
    }
    const changedDevice = !e || !sameInstance(target, t, expected, e);
    const sets = DEVICE_RUNTIME.map((n) => [n, getAttr(tagC, n)]);
    const serialChanged = !!b && !!a && getAttr(before.slice(b.tagStart, b.tagEnd), SERIAL) !== getAttr(after.slice(a.tagStart, a.tagEnd), SERIAL);
    if (!serialChanged) sets.push([SERIAL, getAttr(tagC, SERIAL)]);
    const addrs = [addrT, addrE];
    const parts = changedDevice ? partsChanged(target, t, expected, e, addrs) : new Set();
    if (e && addressOf(target, t, addrT) !== addressOf(expected, e, addrE)) parts.add('address');
    if (b && a && groupsReset(before, b, after, a)) parts.add('groups');
    const par = 'ParametersLoaded';
    const paramChanged = parts.has('parameters') || parts.has('application');
    if (quietParams && parts.has('parameters') && !parts.has('application') && (flagOn(getAttr(tagC, par)) || flagOn(getAttr(tagT, par)))
      && !(restoreFlags && flagOn(getAttr(tagT, par)) && b && a && flagReset(par, before, b, after, a)) && quietParams(id, changedParamRefs(target, t, expected, e))) parts.delete('parameters');
    for (const n of LOADED_FLAGS) sets.push([n, !parts.has(FLAG_PART[n]) ? getAttr(tagC, n) : restoreFlags ? getAttr(tagT, n) : null]);
    if (track) track(id, flagOn(getAttr(tagC, 'CommunicationPartLoaded')), flagOn(sets.find(([n]) => n === 'CommunicationPartLoaded')[1]), () => (!paramChanged ? [] : e ? changedParamRefs(target, t, expected, e) : null));
    let newTag = setAttrs(tagT, sets, 'DeviceInstance');
    const secT = securityIn(target, t);
    const secC = securityIn(current, c);
    const ipT = ipConfigIn(target, t);
    const ipC = ipConfigIn(current, c);
    const ipNew = !ipT && ipC && assignedIp(ipC.tag) && getAttr(ipC.tag, 'IPAddress') !== null
      ? setAttrs('<IPConfig/>', [['Assign', 'Auto'], ['IPAddress', getAttr(ipC.tag, 'IPAddress')]], 'IPConfig') : '';
    const secNew = !secT && secC && SECURITY_RUNTIME.some((n) => getAttr(secC.tag, n) !== null)
      ? setAttrs('<Security/>', SECURITY_RUNTIME.map((n) => [n, getAttr(secC.tag, n)]), 'Security') : '';
    if (ipNew || secNew) {
      if (tagT.endsWith('/>')) newTag = `${newTag.replace(/\s*\/>$/, '>')}${ipNew}${secNew}</DeviceInstance>`;
      else {
        const body = target.slice(t.tagEnd, t.end);
        const at = (re) => { const m = re.exec(body); return m ? m.index : body.lastIndexOf('</DeviceInstance>') >= 0 ? body.lastIndexOf('</DeviceInstance>') : body.length; };
        const secPos = t.tagEnd + at(/<(?:BusInterfaces|RfFastAckSlots)\b/);
        const ipPos = t.tagEnd + at(/<(?:Security|BusInterfaces|RfFastAckSlots)\b/);
        if (ipNew && secNew) edits.push({ start: secPos, end: secPos, text: ipNew + secNew });
        else if (ipNew) edits.push({ start: ipPos, end: ipPos, text: ipNew });
        else edits.push({ start: secPos, end: secPos, text: secNew });
      }
    }
    if (newTag !== tagT) edits.push({ start: t.tagStart, end: t.tagEnd, text: newTag });
    if (secT) {
      const sec = SECURITY_RUNTIME.map((n) => [n, secC ? getAttr(secC.tag, n) : null]);
      const newSec = setAttrs(secT.tag, sec, 'Security');
      if (newSec !== secT.tag) edits.push({ start: secT.start, end: secT.end, text: newSec });
    }
    if (ipT && ipC && assignedIp(ipT.tag) && assignedIp(ipC.tag)) {
      const newIp = setAttrs(ipT.tag, [['IPAddress', getAttr(ipC.tag, 'IPAddress')]], 'IPConfig');
      if (newIp !== ipT.tag) edits.push({ start: ipT.start, end: ipT.end, text: newIp });
    }
  }
  let text = target;
  for (const ed of edits.sort((x, y) => y.start - x.start)) text = text.slice(0, ed.start) + ed.text + text.slice(ed.end);
  return { text };
}
