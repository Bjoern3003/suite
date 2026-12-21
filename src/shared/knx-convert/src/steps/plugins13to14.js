import { parseXml, child, writeXml } from '../xml.js';

const HAGER = {
  attr: 'EtsDownloadPlugin',
  guids: ['000B8A16-FD82-4319-88A9-29EBBAF186DE', '8EF0B7D0-DF45-49A4-9E92-001EE739B968', 'B385ADFE-A7D2-4503-9657-D49E97FF9FF4', 'EE07B2F0-8307-4D7E-B51C-7FD982981BA3'],
  baggages: ['OptimizeDownload.2EInstaller', 'OptimizeDownload2.2EInstaller', 'OptimizeDownload.2EPlugin', 'OptimizeDownload2.2EPlugin', 'OptimizeDL-Data', 'OptimizeDL2-Data'],
  exception: false,
  patch: (app, statics, rep) => hagerLoadProcedures(app, statics, rep),
  note: 'hagerDownloadPluginReplaced',
};
const BYTE_SWAPPER = {
  attr: 'EtsDownloadPlugin',
  guids: ['15053D1A-12DE-462A-AEE9-E967A27EFF5B', 'A81BCB76-1133-4316-929D-1409CEA0EC4D'],
  baggages: ['M-0002_BG-AbbUsU', 'M-0002_BG-ABB.5FDNLD', 'M-0007_BG-AbbUsU', 'M-0007_BG-ABB.5FDNLD', 'M-0007_BG-USU'],
  exception: true,
  patch: (app, statics) => { compareProp(app, statics); downloadOptions(statics); },
  note: 'abbDownloadPluginReplaced',
};
const COMFORT_UI = {
  attr: 'EtsUiPlugin',
  guids: ['72850951-0DFE-400B-807E-F875C89E4365', '1F9E1537-9A42-4E87-9D75-CCA0065EF9A1'],
  baggages: ['M-0002_BG--ABB.5FMC10', 'M-0002_BG--DeviceConfigurationConverter', 'M-0002_BG-StdParamDialogMitKonv', 'M-0007_BG--ABB.5FMC10', 'M-0007_BG--DeviceConfigurationConverter', 'M-0007_BG-StdParamDialogMitKonv'],
  exception: true,
  patch: null,
  note: 'abbUiPluginReplaced',
};
const PLUGIN_ERSATZ = [['hager', HAGER], ['byteSwapper', BYTE_SWAPPER], ['comfortUi', COMFORT_UI]];
const ABB = PLUGIN_ERSATZ.filter(([, cfg]) => cfg.exception);
const MUST_REMAIN = [41048, 41073, 41115, 41116, 41119, 41120, 41121, 41122];

const kidsOf = (e, name) => (e ? e.children.filter((c) => c.name === name) : []);
const childOf = (e, name) => e?.children.find((c) => c.name === name);

function mustRemain(id) {
  const m = /^M-([0-9A-Fa-f]{4})_A-([0-9A-Fa-f]{4})-[0-9A-Fa-f]{2}-[0-9A-Fa-f]{4}(?:-O([0-9A-Fa-f]{4}))?/.exec(id);
  if (!m || !MUST_REMAIN.includes(parseInt(m[2], 16))) return false;
  return parseInt(m[1], 16) === 2 || (m[3] !== undefined && parseInt(m[3], 16) === 2);
}

function guidOf(v) {
  const s = String(v).trim().replace(/^[{(](.*)[})]$/, '$1');
  const hex = /^[0-9A-Fa-f]{8}-?[0-9A-Fa-f]{4}-?[0-9A-Fa-f]{4}-?[0-9A-Fa-f]{4}-?[0-9A-Fa-f]{12}$/.test(s) ? s.replace(/-/g, '').toUpperCase() : null;
  return hex && `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const stateOf = (shared, key) => (shared[key] ??= { apps: [], uses: new Map(), removed: new Map() });
const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
const isPluginBaggage = (cfg, refId) => refId !== undefined && cfg.baggages.some((b) => refId.includes(b));

export function replacePlugins(app, shared, rep) {
  for (const [key, cfg] of PLUGIN_ERSATZ) replaceOne(app, cfg, stateOf(shared, key), rep);
}

function replaceOne(app, cfg, st, rep) {
  const id = app.attrs.Id;
  if (id === undefined) return;
  const statics = childOf(app, 'Static');
  if (cfg.exception && mustRemain(id)) {
    for (const ext of kidsOf(statics, 'Extension')) for (const b of kidsOf(ext, 'Baggage')) if (b.attrs.RefId !== undefined) push(st.uses, id, b.attrs.RefId);
    return;
  }
  const ext = childOf(statics, 'Extension');
  if (!ext) return;
  for (const c of ext.children) if (isPluginBaggage(cfg, c.attrs.RefId)) push(st.uses, id, c.attrs.RefId);
  const v = ext.attrs[cfg.attr];
  if (v === undefined || v === '' || !cfg.guids.includes(guidOf(v))) return;
  delete ext.attrs[cfg.attr];
  rep.drop('Extension', cfg.attr);
  ext.children = ext.children.filter((c) => {
    if (!isPluginBaggage(cfg, c.attrs.RefId)) return true;
    push(st.removed, id, c.attrs.RefId);
    const used = st.uses.get(id);
    if (used) { const i = used.indexOf(c.attrs.RefId); if (i >= 0) used.splice(i, 1); if (!used.length) st.uses.delete(id); }
    rep.drop('Extension/Baggage', '');
    return false;
  });
  if (!ext.children.length) statics.children = statics.children.filter((c) => c !== ext);
  cfg.patch?.(app, statics, rep);
  if (!st.apps.includes(id)) st.apps.push(id);
  rep.note(cfg.note, { application: id });
}

const HAGER_RESETS = [
  { inline: '04', appliesTo: 'full,grp', eraseCode: '6' },
  { inline: '10', appliesTo: 'full,par', eraseCode: '5' },
];
function hagerLoadProcedures(app, statics, rep) {
  const obj = { 'MV-0701': '5', 'MV-07B0': '6' }[app.attrs.MaskVersion];
  const lps = kidsOf(childOf(statics, 'LoadProcedures'), 'LoadProcedure');
  let missing = obj === undefined;
  for (const r of obj === undefined ? [] : HAGER_RESETS) {
    const lp = lps.find((p) => p.children.some((c) => isInvoke(c, obj, r)));
    if (!lp) { missing = true; continue; }
    const i = lp.children.findIndex((c) => isInvoke(c, obj, r));
    lp.children[i] = { name: 'LdCtrlMasterReset', attrs: { AppliesTo: r.appliesTo, EraseCode: r.eraseCode, ChannelNumber: '0' }, children: [] };
  }
  if (missing) rep.note('hagerLoadProceduresUnchanged', { application: app.attrs.Id, maskVersion: app.attrs.MaskVersion ?? '' });
}
const isInvoke = (c, obj, r) => c.name === 'LdCtrlInvokeFunctionProp' && c.attrs.ObjIdx === obj && c.attrs.PropId === '52' && c.attrs.InlineData === r.inline && c.attrs.AppliesTo === r.appliesTo;

function compareProp(app, statics) {
  const lp = childOf(childOf(statics, 'LoadProcedures'), 'LoadProcedure');
  if (!lp) return;
  const node = { name: 'LdCtrlCompareProp', attrs: { ObjIdx: '3', PropId: '13', InlineData: `0000${app.attrs.Id.substring(9, 13)}00`, Mask: '0000FFFF00' }, children: [] };
  const at = lp.children.findIndex((c) => c.name === 'LdCtrlConnect');
  lp.children.splice(at + 1, 0, node);
}

function downloadOptions(statics) {
  let options = childOf(statics, 'Options');
  if (!options) { options = { name: 'Options', attrs: {}, children: [] }; statics.children.push(options); }
  options.attrs.ParameterByteOrder = 'LittleEndian';
  options.attrs.PromptBeforeFullDownload = 'true';
  options.attrs.PreferPartialDownloadIfApplicationLoaded = 'true';
  options.attrs.LegacyPatchManufacturerIdInTaskSegment = 'true';
}

const lower = (s) => s.replace(/\\/g, '/').toLowerCase();
const fileOf = (names, manu, file) => names.find((n) => lower(n).endsWith(`${manu.toLowerCase()}/${file}`));
const isTrue = (v) => v !== undefined && ['true', '1'].includes(String(v).trim());

export function finishPlugins({ files, names, shared, options = {} }) {
  const out = {};
  const removed = [];
  const notes = [];
  const textOf = (n) => out[n] ?? files[n];
  const hager = shared.hager;
  if (hager?.apps.length) {
    hagerHardware(hager, names, textOf, out, notes, baggageFiles(files, options.baggages), options.deflateRaw);
    removeBaggages(hager, names, textOf, out, removed, notes);
  }
  for (const [key] of ABB) {
    const st = shared[key];
    if (st?.apps.length) resetNoDownload(st, names, textOf, out, notes);
  }
  for (const [key] of ABB) {
    const st = shared[key];
    if (st?.apps.length) resetNoDownload(st, names, textOf, out, notes);
  }
  for (const [key] of PLUGIN_ERSATZ) {
    const st = shared[key];
    if (st?.apps.length) removeBaggages(st, names, textOf, out, removed, notes);
  }
  for (const n of removed) delete out[n];
  return { files: out, changed: new Set(Object.keys(out)), removed, notes };
}

function baggageFiles(files, baggages) {
  const m = new Map();
  for (const [k, v] of Object.entries(files)) m.set(lower(k), { name: k, text: v });
  for (const [k, v] of baggages instanceof Map ? baggages : Object.entries(baggages ?? {})) m.set(lower(k), { name: k, bytes: v });
  return m;
}
const textOfEntry = (e) => (e.text ?? new TextDecoder('utf-8').decode(e.bytes)).replace(/^﻿/, '');
const dirOf = (name) => name.slice(0, Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

function hagerHardware(st, names, textOf, out, notes, pkg, deflateRaw) {
  for (const manu of manusOf(st.apps)) {
    const name = fileOf(names, manu, 'hardware.xml');
    if (!name) continue;
    const knx = child(parseXml(textOf(name)), 'KNX');
    const hws = kidsOf(childOf(knx, 'ManufacturerData'), 'Manufacturer').flatMap((m) => kidsOf(childOf(m, 'Hardware'), 'Hardware'));
    const dir = lower(dirOf(name));
    let count = 0;
    for (const id of st.apps.filter((a) => a.slice(0, 6) === manu)) {
      const h2ps = hws.flatMap((hw) => kidsOf(childOf(hw, 'Hardware2Programs'), 'Hardware2Program'))
        .filter((h) => kidsOf(h, 'ApplicationProgramRef').some((r) => r.attrs.RefId === id));
      const skip = (reason) => notes.push({ code: 'hagerImageSkipped', file: name, params: { application: id, reason } });
      const target = targetPathOf(st, id, names, textOf);
      if (target === null) { skip('targetPath'); continue; }
      const folder = dataFolder(pkg, dir, target);
      if (folder === null) { skip('folder'); continue; }
      const prefix = `data_${id.substring(9, 13)}v${id.substring(14, 16)}_`.toLowerCase();
      const file = [...pkg.keys()].filter((k) => k.startsWith(folder) && !k.slice(folder.length).includes('/') && baseOf(k).startsWith(prefix))
        .sort((a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0))[0];
      if (!h2ps.length) continue;
      if (!file) { skip('dataFile'); continue; }
      if (typeof deflateRaw !== 'function') { skip('codec'); continue; }
      let image;
      try { image = pluginImage(textOfEntry(pkg.get(file)), deflateRaw); } catch { skip('format'); continue; }
      for (const h of h2ps) { setAfterHash(h, image); count++; }
    }
    objectModelHardware(knx);
    out[name] = writeXml(knx, { crlf: true });
    if (count) notes.push({ code: 'hagerImageAdded', file: name, params: { count } });
  }
}

function targetPathOf(st, id, names, textOf) {
  const first = st.removed.get(id)?.[0];
  if (first === undefined) return null;
  const manu = id.slice(0, 6);
  const candidates = [fileOf(names, manu, 'baggages.xml'), ...names].filter(Boolean);
  for (const n of candidates) {
    const t = textOf(n);
    if (typeof t !== 'string' || !t.includes('<Baggages')) continue;
    const knx = child(parseXml(t), 'KNX');
    const list = kidsOf(childOf(knx, 'ManufacturerData'), 'Manufacturer').flatMap((m) => kidsOf(childOf(m, 'Baggages'), 'Baggage'));
    const b = list.find((x) => x.attrs.Id === first);
    if (!b) return null;
    return b.attrs.TargetPath ?? null;
  }
  return null;
}

function dataFolder(pkg, dir, target) {
  const t = lower(target).replace(/\/+$/, '');
  const direct = `${dir}baggages/${t ? `${t}/` : ''}`;
  const keys = [...pkg.keys()];
  if (keys.some((k) => k.startsWith(direct))) return direct;
  for (const k of keys) {
    if (!k.startsWith(dir)) continue;
    const parts = k.slice(dir.length).split('/');
    const i = parts.slice(0, -1).indexOf(t);
    if (t && i >= 0) return `${dir}${parts.slice(0, i + 1).join('/')}/`;
  }
  return null;
}

function setAfterHash(h2p, { checkSums, loadedImage }) {
  const attrs = {};
  for (const [k, v] of Object.entries(h2p.attrs)) {
    if (k === 'CheckSums' || k === 'LoadedImage') continue;
    attrs[k] = v;
    if (k === 'Hash') { attrs.CheckSums = checkSums; attrs.LoadedImage = loadedImage; }
  }
  if (attrs.CheckSums === undefined) { attrs.CheckSums = checkSums; attrs.LoadedImage = loadedImage; }
  h2p.attrs = attrs;
}

const SPACES = { StandardMemory: 1, RelativeMemory: 12, AppProperty: 5 };

export function pluginImage(text, deflateRaw) {
  const root = parseXml(text).children[0];
  if (!root || root.name.replace(/^.*:/, '') !== 'DefaultData') throw new Error('Not the expected XML format');
  const hex16 = (v) => {
    if (v === undefined) return 0;
    if (!/^\s*(0x)?[0-9A-Fa-f]{1,4}\s*$/.test(v)) throw new Error(`hex ${v}`);
    return parseInt(v.trim().replace(/^0x/i, ''), 16);
  };
  const dec = (v) => {
    if (!/^\s*\+?\d+\s*$/.test(v ?? '')) throw new Error(`Zahl ${v}`);
    return Number(v) & 0xffff;
  };
  const crcP = hex16(root.attrs.ParameterCRC);
  const crcO = hex16(root.attrs.ObjectTableCRC);
  const cs = writer();
  cs.u32(65537); cs.u32(3); cs.u32(1); cs.u32(5); cs.u16(0); cs.u16(53); cs.u32(0); cs.u32(4);
  cs.u8(crcP >> 8); cs.u8(crcP); cs.u8(crcO >> 8); cs.u8(crcO);
  const segs = root.children.filter((c) => c.name === 'Segment');
  const w = writer();
  w.u32(65537);
  w.u32(segs.length);
  for (const s of segs) {
    const space = SPACES[s.attrs.AddressSpace];
    if (space === undefined) throw new Error(`Unsupported AddressSpace ${s.attrs.AddressSpace}`);
    w.u32(space);
    w.u16(space === 1 ? 0 : dec(s.attrs.ObjectIdx));
    w.u16(space === 1 ? 0 : space === 12 ? 7 : dec(s.attrs.PropertyId));
    w.u32(hex16(s.attrs.Offset));
    const data = childOf(s, 'Data');
    if (!data) throw new Error('Data fehlt');
    const bytes = textContent(data).split(' ').map((b) => {
      if (!/^[0-9A-Fa-f]{1,2}$/.test(b)) throw new Error(`Byte ${b}`);
      return parseInt(b, 16);
    });
    w.u32(bytes.length);
    w.u8(1);
    for (const b of bytes) w.u8(b);
  }
  return { checkSums: toBase64(cs.done()), loadedImage: toBase64(Uint8Array.from(deflateRaw(w.done()))) };
}

const textContent = (e) => (e.children.length ? (e.texts ?? []).map((t) => t.text).join('') + e.children.map(textContent).join('') : e.text ?? '');

function writer() {
  const out = [];
  return {
    u8(x) { out.push(x & 0xff); },
    u16(x) { out.push(x & 0xff, (x >> 8) & 0xff); },
    u32(x) { out.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff); },
    done() { return Uint8Array.from(out); },
  };
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const manusOf = (apps) => [...new Set(apps.map((a) => a.slice(0, 6)))];

function resetNoDownload(st, names, textOf, out, notes) {
  for (const manu of manusOf(st.apps)) {
    const name = fileOf(names, manu, 'hardware.xml');
    if (!name) continue;
    const knx = child(parseXml(textOf(name)), 'KNX');
    const m = kidsOf(childOf(knx, 'ManufacturerData'), 'Manufacturer').find((x) => x.attrs.RefId === manu);
    if (!m) continue;
    let count = 0;
    for (const id of st.apps.filter((a) => a.slice(0, 6) === manu)) {
      for (const hw of kidsOf(childOf(m, 'Hardware'), 'Hardware')) {
        if (!isTrue(hw.attrs.NoDownloadWithoutPlugin)) continue;
        const refs = kidsOf(childOf(hw, 'Hardware2Programs'), 'Hardware2Program').map((h) => childOf(h, 'ApplicationProgramRef')?.attrs.RefId);
        if (!refs.includes(id)) continue;
        hw.attrs.NoDownloadWithoutPlugin = 'false';
        count++;
      }
    }
    if (!count) continue;
    objectModelHardware(knx);
    out[name] = writeXml(knx, { crlf: true });
    notes.push({ code: 'noDownloadWithoutPluginReset', file: name, params: { count } });
  }
}

function removeBaggages(st, names, textOf, out, removed, notes) {
  for (const manu of manusOf(st.apps)) {
    const name = fileOf(names, manu, 'baggages.xml');
    if (!name) return;
    const knx = child(parseXml(textOf(name)), 'KNX');
    const list = childOf(childOf(childOf(knx, 'ManufacturerData'), 'Manufacturer'), 'Baggages');
    const done = new Set();
    let count = 0;
    for (const id of st.apps) {
      for (const bid of st.removed.get(id) ?? []) {
        if (done.has(bid)) continue;
        const used = [...st.uses].some(([app, refs]) => app.startsWith(manu) && refs.includes(bid));
        if (!used && list) {
          const b = list.children.find((c) => c.name === 'Baggage' && c.attrs.Id === bid);
          if (b) {
            list.children = list.children.filter((c) => c !== b);
            const dir = name.slice(0, Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
            const target = (b.attrs.TargetPath ?? '').replace(/\\/g, '/');
            removed.push(`${dir}Baggages/${target ? `${target}/` : ''}${b.attrs.Name ?? ''}`);
            count++;
          }
        }
        done.add(bid);
      }
    }
    if (count) notes.push({ code: 'pluginBaggagesRemoved', file: name, params: { count } });
    if (list && !list.children.length) removed.push(name);
    else if (count) out[name] = writeXml(knx, { crlf: true });
  }
}

const HW_ATTRS = {
  Hardware: {
    BusCurrent: ['float'], IsAccessory: ['bool', 'false'], HasIndividualAddress: ['bool'], HasApplicationProgram: ['bool'],
    HasApplicationProgram2: ['bool', 'false'], IsPowerSupply: ['bool', 'false'], IsChoke: ['bool', 'false'], IsCoupler: ['bool', 'false'],
    IsPowerLineRepeater: ['bool', 'false'], IsPowerLineSignalFilter: ['bool', 'false'], IsCable: ['bool', 'false'], IsIPEnabled: ['bool', 'false'],
    IsRFRetransmitter: ['bool', 'false'], RuntimeUnidirectional: ['bool', 'false'], RFDeviceMode: ['string', 'Ready'],
    NoDownloadWithoutPlugin: ['bool', 'false'], NonRegRelevantDataVersion: ['ushort', '0'],
  },
  Product: { IsRailMounted: ['bool'], WidthInMillimeter: ['float'], NonRegRelevantDataVersion: ['ushort', '0'] },
  TranslationUnit: { Version: ['int', '0'] },
};

export function netFloat(v) {
  const x = Number(String(v).trim());
  if (!Number.isFinite(x)) return v;
  const f = Math.fround(x);
  if (f === 0) return '0';
  let p = 1;
  while (p < 9 && Math.fround(Number(f.toPrecision(p))) !== f) p++;
  const [mant, e] = f.toExponential(p - 1).split('e');
  const exp = Number(e);
  const digits = mant.replace(/[-.]/g, '').replace(/0+$/, '') || '0';
  const sign = f < 0 ? '-' : '';
  if (exp >= (p <= 7 ? 7 : 9) || exp < -4) {
    return `${sign}${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  if (exp < 0) return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
  return `${sign}${digits.length > exp + 1 ? `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}` : digits + '0'.repeat(exp + 1 - digits.length)}`;
}

function normalize(type, v) {
  const s = String(v).trim();
  if (type === 'bool') return s === '1' || s === 'true' ? 'true' : s === '0' || s === 'false' ? 'false' : v;
  if (type === 'float') return netFloat(v);
  if (type === 'int') return /^[+-]?\d+$/.test(s) ? String(Number(s)) : v;
  if (type === 'ushort') return /^\+?\d+$/.test(s) ? String(Number(s)) : v;
  return v;
}

export function objectModelHardware(knx) {
  const walk = (e) => {
    const spec = HW_ATTRS[e.name];
    if (spec) {
      for (const [a, [type, def]] of Object.entries(spec)) {
        if (e.attrs[a] === undefined) continue;
        const v = normalize(type, e.attrs[a]);
        if (def !== undefined && v === def) delete e.attrs[a];
        else e.attrs[a] = v;
      }
    }
    for (const c of e.children) walk(c);
  };
  walk(knx);
}

export function exportPluginState(shared) {
  const out = {};
  for (const [key] of PLUGIN_ERSATZ) {
    const st = shared[key];
    if (!st) continue;
    out[key] = { apps: [...st.apps], uses: [...st.uses].map(([k, v]) => [k, [...v]]), removed: [...st.removed].map(([k, v]) => [k, [...v]]) };
  }
  return out;
}

export function importPluginState(states) {
  const shared = {};
  for (const state of Array.isArray(states) ? states : [states]) {
    for (const [key] of PLUGIN_ERSATZ) {
      const s = state?.[key];
      if (!s) continue;
      const st = stateOf(shared, key);
      for (const id of s.apps ?? []) if (!st.apps.includes(id)) st.apps.push(id);
      for (const [id, refs] of s.uses ?? []) for (const r of refs) push(st.uses, id, r);
      for (const [id, refs] of s.removed ?? []) for (const r of refs) push(st.removed, id, r);
    }
  }
  return shared;
}
