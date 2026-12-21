import { parseXml, child, writeXml } from '../xml.js';
import { streamRewrite, StreamUnsupported } from '../stream.js';
import { schemaOfXml, ns, ETS6_HEAD } from '../schema.js';
import { ConvertError, withApplication } from '../errors.js';
import { computeProductHash, computeHardware2ProgramHash } from '../hash.js';

const LINE_KEEP = ['Id', 'Name', 'Address', 'Comment', 'CompletionStatus', 'Description', 'Puid'];
const SEGMENT_KIDS = ['DeviceInstance', 'BusAccess', 'AdditionalGroupAddresses'];
const MT_RF = 'MT-2';
const RF_ATTRS = ['RFRxCapabilities', 'RFTxCapabilities'];

const EDI_IP_TUNNEL = '{13BEC8E3-969D-4604-83F4-5EBF418E54F6}';
const EDI_EIBLIB = '{EE530A02-D041-11D4-8B6E-0000E86A80B2}';
const EDI_USB = '{273A2B65-F373-417D-8AB9-CC4399D6CC12}';
export function busAccessParameter(edi, parameter) {
  const old = new Map();
  for (const piece of String(parameter ?? '').split(';')) {
    const kv = piece.split('=');
    if (kv.length === 2) old.set(kv[0].toLowerCase(), kv[1]);
  }
  const bool = (key, test) => (old.has(key) ? (test(old.get(key).toLowerCase()) ? 'True' : 'False') : undefined);
  let fields;
  switch (String(edi ?? '').toUpperCase()) {
    case EDI_IP_TUNNEL: fields = [['Type', 'IpTunneling'], ['HostAddress', old.get('ipaddr')], ['IpPort', old.get('port')], ['UseNat', bool('nat', (v) => v === 'on')], ['Name', old.get('name')]]; break;
    case EDI_EIBLIB: fields = [['Type', 'Eiblib'], ['IpAddress', old.get('server')], ['ConfigPort', old.get('configport')], ['ReadPort', old.get('readport')], ['WritePort', old.get('writeport')], ['UseTcp', bool('protocol', (v) => v === 'tcp')], ['ComPort', old.get('com')], ['Name', old.get('name')]]; break;
    case EDI_USB: fields = [['Type', 'Usb']]; break;
    default: return null;
  }
  return fields.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(';') || null;
}

const walk = (e, fn) => { fn(e); for (const c of e.children) walk(c, fn); };
export const emptyReport = () => ({ dropped: [], moved: [], added: [], notes: [] });
const unchanged = (text) => ({ text, changed: false, report: emptyReport() });

export function recomputeProductHashes(hardwareEl, { schema = 0 } = {}) {
  let n = 0;
  const products = child(hardwareEl, 'Products')?.children.filter((c) => c.name === 'Product') ?? [];
  for (const p of products) {
    if (p.attrs.Hash === undefined) continue;
    p.attrs.Hash = computeProductHash(hardwareEl.attrs, p.attrs, { schema });
    n++;
  }
  return n;
}

export function recomputeHardware2ProgramHashes(hardwareEl, applicationProgramHashes, { schema = 0, strict = false, file = null } = {}) {
  let computed = 0;
  let skipped = 0;
  const h2ps = child(hardwareEl, 'Hardware2Programs')?.children.filter((c) => c.name === 'Hardware2Program') ?? [];
  const hashOf = (refId) => (applicationProgramHashes instanceof Map ? applicationProgramHashes.get(refId) : applicationProgramHashes?.[refId]);
  for (const h2p of h2ps) {
    if (h2p.attrs.Hash === undefined) continue;
    const refIds = h2p.children.filter((c) => c.name === 'ApplicationProgramRef').map((r) => r.attrs.RefId);
    const hashes = refIds.map(hashOf);
    if (strict && hashes.some((h) => h === undefined)) {
      throw new ConvertError('hashInputMissing', `Datei ${file ?? '?'}: Hardware2Program ${h2p.attrs.Id ?? '?'}: ApplicationProgram@Hash der referenzierten Applikation fehlt (Applikation nicht im Aufruf oder ohne Hash).`, { file, hardware2Program: h2p.attrs.Id ?? null, applicationRefs: refIds.filter((r, i) => hashes[i] === undefined) });
    }
    if ((!refIds.length && schema === 14) || hashes.some((h) => h === undefined)) { skipped++; continue; }
    const refs = refIds.map((refId, i) => ({ refId, applicationProgramHash: hashes[i] }));
    try { h2p.attrs.Hash = computeHardware2ProgramHash(hardwareEl.attrs, h2p.attrs, refs, { schema }); } catch (e) {
      if (!(e instanceof ConvertError) || e.details.file !== undefined) throw e;
      throw withApplication(e, file, e.details.refId);
    }
    computed++;
  }
  return { computed, skipped };
}

export function setRoot(knx, schema, head) {
  const attrs = {};
  for (const [k, v] of Object.entries(knx.attrs)) if (k !== 'xmlns') attrs[k] = v;
  if (head) { attrs.CreatedBy = head.createdBy; attrs.ToolVersion = head.toolVersion; }
  attrs.xmlns = ns(schema);
  knx.attrs = attrs;
}

function projectInfo(text, ctx, head) {
  const knx = child(parseXml(text, { normalizeAttrSpace: true }), 'KNX');
  const report = emptyReport();
  setRoot(knx, 21, head);
  const pi = child(child(knx, 'Project'), 'ProjectInformation');
  if (pi) {
    if (pi.attrs.ProjectPassword !== undefined) { delete pi.attrs.ProjectPassword; report.dropped.push({ element: 'ProjectInformation', attribute: 'ProjectPassword', count: 1 }); }
    if (ctx.state.maxPuid > (Number(pi.attrs.LastUsedPuid) || 0)) pi.attrs.LastUsedPuid = String(ctx.state.maxPuid);
  }
  return { text: writeXml(knx), changed: true, report };
}

function installation(text, ctx, head) {
  const knx = child(parseXml(text, { normalizeAttrSpace: true }), 'KNX');
  const report = emptyReport();
  const state = ctx.state;
  setRoot(knx, 21, head);
  const ids = new Set();
  let maxS = 0;
  walk(knx, (e) => {
    if (e.attrs.Id) ids.add(e.attrs.Id);
    const s = /_S-(\d+)$/.exec(e.attrs.Id ?? '');
    if (s) maxS = Math.max(maxS, Number(s[1]));
    if (e.attrs.Puid && Number(e.attrs.Puid) > state.maxPuid) state.maxPuid = Number(e.attrs.Puid);
  });
  const nextPuid = () => String(++state.maxPuid);
  const inst = child(child(child(knx, 'Project'), 'Installations'), 'Installation');
  if (inst && !child(inst, 'GroupAddresses')) {
    const at = inst.children.findIndex((c) => c.name === 'Locations');
    const after = at >= 0 ? at : inst.children.findIndex((c) => c.name === 'Topology');
    inst.children.splice(after + 1, 0, { name: 'GroupAddresses', attrs: {}, children: [{ name: 'GroupRanges', attrs: {}, children: [] }] });
    report.added.push({ element: 'GroupAddresses' });
  }
  const lineEls = [];
  walk(knx, (e) => { if (e.name === 'Line') lineEls.push(e); });
  let stdRemoved = 0;
  walk(knx, (e) => {
    if (e.name !== 'Area') return;
    const areaNo = Number(e.attrs.Address);
    if (e.attrs.Address === '0' && e.attrs.Name === 'Backbone Bereich') {
      delete e.attrs.Name; report.dropped.push({ element: 'Area', attribute: 'Name', count: 1 }); stdRemoved++;
    }
    for (const l of e.children) {
      if (l.name !== 'Line' || l.attrs.Address !== '0') continue;
      if (l.attrs.Name === (areaNo === 0 ? 'Bereichslinie' : 'Hauptlinie')) {
        delete l.attrs.Name; report.dropped.push({ element: 'Line', attribute: 'Name', count: 1 }); stdRemoved++;
      }
    }
  });
  { const ins = child(child(child(knx, 'Project'), 'Installations'), 'Installation'); if (ins && ins.attrs.DefaultLine !== undefined) { delete ins.attrs.DefaultLine; report.dropped.push({ element: 'Installation', attribute: 'DefaultLine', count: 1 }); } }
  walk(knx, (e) => {
    const std = e.name === 'Area' ? 'Neuer Bereich' : e.name === 'Line' ? 'Neue Linie' : null;
    if (std && e.attrs.Name === std) { delete e.attrs.Name; report.dropped.push({ element: e.name, attribute: 'Name', count: 1 }); stdRemoved++; }
  });
  if (stdRemoved) report.notes.push({ code: 'ets5DefaultNameRemoved', params: { count: stdRemoved } });
  let autoCopyLeft = 0;
  walk(knx, (e) => {
    if (e.name !== 'DeviceInstance') return;
    const box = e.children.find((c) => c.name === 'BinaryData');
    for (const bd of box?.children ?? []) {
      if (bd.name !== 'BinaryData' || bd.attrs.AutoCopy === undefined) continue;
      const attrs = {};
      for (const [k, v] of Object.entries(bd.attrs)) { if (k !== 'AutoCopy') attrs[k] = v; else if (v !== '') attrs.DoNotCopy = v; }
      bd.attrs = attrs;
      report.moved.push({ attribute: 'BinaryData@AutoCopy', count: 1 });
    }
  });
  walk(knx, (e) => { if (e.name === 'BinaryData' && e.attrs.AutoCopy !== undefined) { delete e.attrs.AutoCopy; autoCopyLeft++; } });
  if (autoCopyLeft) report.dropped.push({ element: 'BinaryData', attribute: 'AutoCopy', count: autoCopyLeft });
  let baMapped = 0;
  let baRemoved = 0;
  walk(knx, (e) => {
    if (!e.children.some((c) => c.name === 'BusAccess')) return;
    e.children = e.children.filter((c) => {
      if (c.name !== 'BusAccess') return true;
      const p = e.name === 'Installation' ? null : busAccessParameter(c.attrs.Edi, c.attrs.Parameter);
      if (!p) { baRemoved++; return false; }
      delete c.attrs.Edi;
      c.attrs.Parameter = p;
      baMapped++;
      return true;
    });
  });
  if (baMapped) report.moved.push({ attribute: 'BusAccess@Parameter', count: baMapped });
  if (baRemoved) report.dropped.push({ element: 'BusAccess', attribute: '', count: baRemoved });
  let segments = 0;
  for (const line of lineEls) {
    const lineKids = line.children;
    const moving = lineKids.filter((c) => SEGMENT_KIDS.includes(c.name));
    const existing = lineKids.find((c) => c.name === 'Segment');
    const rank = (c) => SEGMENT_KIDS.indexOf(c.name);
    if (existing) {
      existing.children = [...moving, ...existing.children].sort((a, b) => rank(a) - rank(b));
      line.children = lineKids.filter((c) => !moving.includes(c));
      continue;
    }
    const prefix = (line.attrs.Id ?? '').replace(/_[A-Za-z]+-\d+$/, '');
    const lineNo = /_L-(\d+)$/.exec(line.attrs.Id ?? '')?.[1];
    let id = lineNo !== undefined ? `${prefix}_S-${lineNo}` : null;
    if (id === null || ids.has(id)) do { id = `${prefix}_S-${++maxS}`; } while (ids.has(id));
    ids.add(id);
    const seg = { name: 'Segment', attrs: { Id: id, Number: '0', MediumTypeRefId: line.attrs.MediumTypeRefId ?? 'MT-0' }, children: moving };
    if (line.attrs.DomainAddress !== undefined) seg.attrs.DomainAddress = line.attrs.DomainAddress;
    seg.attrs.Puid = nextPuid();
    const attrs = {};
    for (const k of Object.keys(line.attrs)) {
      if (!LINE_KEEP.includes(k)) continue;
      if (k === 'Name' && line.attrs.Name === '') continue;
      attrs[k] = line.attrs[k];
    }
    line.attrs = attrs;
    line.children = [...lineKids.filter((c) => !moving.includes(c)), seg];
    segments++;
  }
  if (segments) report.moved.push({ attribute: 'Line/Segment', count: segments });
  return { text: writeXml(knx), changed: true, report };
}

function project(text, ctx) {
  if (schemaOfXml(text) !== 20) return unchanged(text);
  const head = ctx.options?.head === undefined ? ETS6_HEAD : ctx.options.head;
  return ctx.role === 'project' ? projectInfo(text, ctx, head) : installation(text, ctx, head);
}

function productTree(text, ctx = {}) {
  if (schemaOfXml(text) !== 20) return unchanged(text);
  const head = ctx.options?.head === undefined ? ETS6_HEAD : ctx.options.head;
  const knx = child(parseXml(text, { normalizeAttrSpace: true }), 'KNX');
  const report = emptyReport();
  const droppedN = new Map();
  const movedN = new Map();
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  let hashComputed = 0;
  let h2pComputed = 0;
  let h2pSkipped = 0;
  setRoot(knx, 21, head);
  walk(knx, (e) => {
    if (e.text) e.text = e.text.replace(/\r\n/g, '\n');
    for (const t of e.texts ?? []) t.text = t.text.replace(/\r\n/g, '\n');
    if (e.name === 'ApplicationProgram' && e.attrs.MaxSecurityProxyIndividualAddressTableEntries !== undefined) {
      delete e.attrs.MaxSecurityProxyIndividualAddressTableEntries;
      count(droppedN, 'ApplicationProgram/MaxSecurityProxyIndividualAddressTableEntries');
    }
    if (e.name === 'Hardware' && e.attrs.Id !== undefined) {
      if (RF_ATTRS.some((a) => e.attrs[a] !== undefined)) {
        const h2ps = child(e, 'Hardware2Programs')?.children.filter((c) => c.name === 'Hardware2Program') ?? [];
        const rfH2ps = h2ps.filter((p) => String(p.attrs.MediumTypes ?? '').split(/\s+/).includes(MT_RF));
        for (const a of RF_ATTRS) {
          const v = e.attrs[a];
          if (v === undefined) continue;
          delete e.attrs[a];
          if (v === '' || !rfH2ps.length) { if (v !== '') count(droppedN, `Hardware/${a}`); continue; }
          for (const p of rfH2ps) if (p.attrs[a] === undefined) { p.attrs[a] = v; count(movedN, a); }
        }
      }
      hashComputed += recomputeProductHashes(e);
      const h2p = recomputeHardware2ProgramHashes(e, ctx.applicationProgramHashes, { strict: ctx.requireHashes === true, file: ctx.name });
      h2pComputed += h2p.computed;
      h2pSkipped += h2p.skipped;
    }
  });
  for (const [k, n] of droppedN) { const [element, attribute] = k.split('/'); report.dropped.push({ element, attribute, count: n }); }
  for (const [attribute, n] of movedN) report.moved.push({ attribute, count: n });
  if (hashComputed) report.notes.push({ code: 'productHashComputed', params: { count: hashComputed } });
  if (h2pComputed) report.notes.push({ code: 'hardware2ProgramHashComputed', params: { count: h2pComputed } });
  if (h2pSkipped) report.notes.push({ code: 'hardware2ProgramHashSkipped', params: { count: h2pSkipped } });
  return { text: writeXml(knx, { crlf: true, collapse: true }), changed: true, report };
}

function productStream(text, ctx, opts = {}) {
  const head = ctx.options?.head === undefined ? ETS6_HEAD : ctx.options.head;
  let dropped = 0;
  const handler = {
    start(el, path) {
      if (!path.length) { setRoot(el, 21, head); return undefined; }
      if (el.name === 'Hardware' || el.name === 'Catalog' || el.name === 'Product') throw new StreamUnsupported(el.name);
      if (el.name === 'ApplicationProgram' && el.attrs.MaxSecurityProxyIndividualAddressTableEntries !== undefined) { delete el.attrs.MaxSecurityProxyIndividualAddressTableEntries; dropped++; }
      return undefined;
    },
    leaf(el, t) { return t.replace(/\r\n/g, '\n'); },
  };
  const out = streamRewrite(text, handler, { crlf: true, collapse: true, normalizeAttrSpace: true, ...opts });
  const report = emptyReport();
  if (dropped) report.dropped.push({ element: 'ApplicationProgram', attribute: 'MaxSecurityProxyIndividualAddressTableEntries', count: dropped });
  return typeof out === 'string' ? { text: out, changed: true, report } : { chunks: out, changed: true, report };
}

function product(text, ctx = {}) {
  if (schemaOfXml(text) !== 20) return unchanged(text);
  try { return productStream(text, ctx); } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  return productTree(text, ctx);
}

export const step20to21 = { id: 'step20to21', from: 20, to: 21, project, product, productTree, productStream };
