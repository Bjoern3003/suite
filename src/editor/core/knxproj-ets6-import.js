import { parseXml, child, decode } from '../../shared/core/xml.js';
import { writeXml } from '../../shared/core/xml-write.js';
import { ETS_USAGE_TAG } from '../../shared/core/knxproj-read.js';

export const ETS6_SPACE_TAGS = ETS_USAGE_TAG;

const TAG_RE = /<(\/)?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>/g;
const ATTR_RE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const WANTED = new Set(['ApplicationProgram', 'Allocator', 'ModuleDef', 'Argument', 'Module', 'NumericArg', 'ComObject', 'ComObjectRef', 'Parameter', 'ParameterRef', 'TranslationElement', 'Translation']);
const KO_ID = /_(?:O|R)-/;
const attrsOf = (raw) => {
  const a = {};
  if (!raw) return a;
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(raw))) a[m[1]] = decode(m[2] ?? m[3]);
  return a;
};
const num = (v) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };

export function appFacts(text) {
  const src = typeof text === 'string' && text.includes('<!') ? text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '') : String(text ?? '');
  let appId = null;
  const alloc = {};
  const args = {};
  const mods = {};
  const objs = new Map();
  const refs = [];
  const params = new Map();
  const prefs = new Map();
  const trans = new Map();
  let aac = null;
  let inDef = false;
  let mod = null;
  let te = null;
  TAG_RE.lastIndex = 0;
  let m;
  const rel = (id) => (id && appId && id.startsWith(`${appId}_`) ? id.slice(appId.length + 1) : id ?? null);
  while ((m = TAG_RE.exec(src))) {
    const name = m[2];
    if (m[1]) {
      if (name === 'ModuleDef') inDef = false;
      else if (name === 'Module') mod = null;
      else if (name === 'TranslationElement') te = null;
      continue;
    }
    if (!WANTED.has(name)) continue;
    const a = attrsOf(m[3]);
    const closed = !!m[4];
    switch (name) {
      case 'ApplicationProgram': if (appId === null) { appId = a.Id ?? null; aac = num(a.AdditionalAddressesCount); } break;
      case 'Allocator': if (a.Id) alloc[rel(a.Id)] = { start: num(a.Start) ?? 0 }; break;
      case 'ModuleDef': inDef = !closed; break;
      case 'Argument': if (inDef && a.Id) args[rel(a.Id)] = { allocates: num(a.Allocates) ?? 0, align: num(a.Alignment) ?? 1 }; break;
      case 'Module':
        if (a.Id) { mods[rel(a.Id)] = { def: rel(a.RefId), args: [] }; mod = closed ? null : mods[rel(a.Id)]; }
        break;
      case 'NumericArg': if (mod && a.RefId) mod.args.push({ ref: rel(a.RefId), ...(a.AllocatorRefId && { alloc: rel(a.AllocatorRefId) }), ...(a.BaseValue !== undefined && { base: rel(a.BaseValue) }), ...(a.Value !== undefined && { value: a.Value }) }); break;
      case 'ComObject': if (a.Id) objs.set(a.Id, { t: a.Text, f: a.FunctionText }); break;
      case 'ComObjectRef': if (a.Id) refs.push({ id: a.Id, t: a.Text, f: a.FunctionText, tpr: a.TextParameterRefId, obj: a.RefId }); break;
      case 'Parameter': if (a.Id && a.Value !== undefined) params.set(a.Id, a.Value); break;
      case 'ParameterRef': if (a.Id) prefs.set(a.Id, { ref: a.RefId, value: a.Value }); break;
      case 'TranslationElement': te = !closed && a.RefId && KO_ID.test(a.RefId) ? a.RefId : null; break;
      case 'Translation':
        if (te && (a.AttributeName === 'Text' || a.AttributeName === 'FunctionText') && a.Text) {
          const t = trans.get(te) ?? { t: [], f: [] };
          t[a.AttributeName === 'Text' ? 't' : 'f'].push(a.Text);
          trans.set(te, t);
        }
        break;
      default:
    }
  }
  if (!appId) return null;
  const coms = {};
  const tp = {};
  const texts = (own, fromObj, key, r) => new Set([own ?? fromObj, ...(trans.get(r.id)?.[key] ?? []), ...(own === undefined ? trans.get(r.obj)?.[key] ?? [] : [])].filter((x) => typeof x === 'string' && x !== ''));
  for (const r of refs) {
    const o = objs.get(r.obj);
    const t = texts(r.t, o?.t, 't', r);
    const f = texts(r.f, o?.f, 'f', r);
    if (!t.size && !f.size) continue;
    coms[rel(r.id)] = { t: [...t], f: [...f], ...(r.tpr && { tpr: rel(r.tpr) }) };
    if (r.tpr && !(rel(r.tpr) in tp)) {
      const p = prefs.get(r.tpr);
      tp[rel(r.tpr)] = p?.value ?? params.get(p?.ref) ?? '';
    }
  }
  return { id: appId, alloc, args, mods, coms, tp, ...(aac > 0 && { aac }) };
}

const PLACEHOLDER = /\{\{\s*\d+\s*(?::\s*([^}]*?))?\s*\}\}/g;
const fill = (tpl, value) => (tpl.includes('{{') ? tpl.replace(PLACEHOLDER, (_, def) => value || (def ?? '')) : tpl);
const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
const shape = (tpl) => new RegExp(`^${tpl.split(PLACEHOLDER).filter((_, i) => i % 2 === 0).map(escapeRe).join('[\\s\\S]*?')}$`);

export const appIdOfHardware2Program = (ref) => { const hp = /^(M-[0-9A-Fa-f]+)_H-.*?_HP-(.+)$/.exec(ref ?? ''); return hp ? `${hp[1]}_A-${hp[2]}` : null; };
export const appIdOfDevice = (d) => {
  const hp = appIdOfHardware2Program(d.attrs.Hardware2ProgramRefId);
  if (hp) return hp;
  const first = (child(d, 'ParameterInstanceRefs')?.children ?? []).find((p) => p.name === 'ParameterInstanceRef');
  return /^(M-[0-9A-Fa-f]+_A-[^_]+)_/.exec(first?.attrs?.RefId ?? '')?.[1] ?? null;
};
const NO_TEMPLATE = { t: [], f: [] };
const alignUp = (v, align) => (align > 1 ? Math.ceil(v / align) * align : v);
const AFTER_ADDITIONAL = new Set(['BinaryData', 'IPConfig', 'Security', 'BusInterfaces', 'RfFastAckSlots']);
const isBare = (c) => !c.children.length && Object.keys(c.attrs).every((k) => k === 'RefId' || k === 'ChannelId');

export const emptyCounts = () => ({ spaceTags: 0, allocatorArgs: 0, allocatorOpen: 0, comTexts: 0, comTextsKept: 0, comTextsUnknown: 0, comRefs: 0, security: 0, nodeTexts: 0, baggages: 0, comOrder: 0, emptyGroupAddresses: 0, extraAddressesAdded: 0, extraAddressesDropped: 0 });

function treeOrder(d) {
  const pos = new Map();
  const add = (e) => { for (const id of (e.attrs.GroupObjectInstances ?? '').split(/ +/)) if (id && !pos.has(id)) pos.set(id, pos.size); for (const c of e.children) add(c); };
  const got = child(d, 'GroupObjectTree');
  if (got) add(got);
  return pos;
}

function* devicesOf(root) {
  const stack = [root];
  while (stack.length) {
    const e = stack.pop();
    if (e.name === 'DeviceInstance') { yield e; continue; }
    for (let i = e.children.length - 1; i >= 0; i--) stack.push(e.children[i]);
  }
}

function moduleArguments(d, facts, counts) {
  const mis = child(d, 'ModuleInstances');
  if (!mis) return;
  const next = new Map();
  for (const mi of mis.children) {
    if (mi.name !== 'ModuleInstance') continue;
    const mod = facts?.mods?.[mi.attrs.RefId];
    for (const arg of child(mi, 'Arguments')?.children ?? []) {
      if (arg.name !== 'Argument' || arg.attrs.Value === undefined || num(arg.attrs.Value) !== null) continue;
      const ref = arg.attrs.RefId;
      const na = mod?.args.find((x) => x.ref === ref);
      const allocId = na?.alloc ?? (facts?.alloc?.[arg.attrs.Value] ? arg.attrs.Value : null);
      if (!allocId && !(!facts && /^L-\d+$/.test(arg.attrs.Value))) continue;
      const def = allocId ? facts.alloc[allocId] : null;
      const spec = facts?.args?.[ref];
      if (!def || !spec || na?.base) { counts.allocatorOpen++; continue; }
      const value = alignUp(next.has(allocId) ? next.get(allocId) : def.start, spec.align);
      next.set(allocId, value + spec.allocates);
      arg.attrs.Value = String(value);
      counts.allocatorArgs++;
    }
  }
}

function comTexts(d, facts, appId, counts) {
  const box = child(d, 'ComObjectInstanceRefs');
  if (!box) return;
  const insts = (child(d, 'ModuleInstances')?.children ?? []).filter((x) => x.name === 'ModuleInstance').map((x) => ({ id: x.attrs.Id, ref: x.attrs.RefId })).sort((a, b) => b.id.length - a.id.length);
  let pir = null;
  const pirValue = (key) => {
    pir ??= new Map((child(d, 'ParameterInstanceRefs')?.children ?? []).filter((p) => p.name === 'ParameterInstanceRef').map((p) => [p.attrs.RefId, p.attrs.Value ?? '']));
    return pir.get(key);
  };
  for (const c of box.children) {
    if (c.name !== 'ComObjectInstanceRef' || (c.attrs.Text === undefined && c.attrs.FunctionText === undefined)) continue;
    const ref = c.attrs.RefId ?? '';
    const inst = insts.find((i) => ref.startsWith(`${i.id}_`));
    const module = !!inst;
    let koRel = ref;
    if (inst) {
      const def = facts?.mods?.[inst.ref]?.def ?? null;
      koRel = def ? `${def}${ref.slice(inst.id.length)}` : null;
    }
    const k = facts && koRel ? facts.coms?.[koRel] ?? NO_TEMPLATE : null;
    for (const [attr, tplKey] of [['Text', 't'], ['FunctionText', 'f']]) {
      const text = c.attrs[attr];
      if (text === undefined) continue;
      if (text === '') { delete c.attrs[attr]; counts.comTexts++; continue; }
      if (!k) { counts.comTextsUnknown++; continue; }
      let same;
      if (module) {
        same = text.includes('{{') && k[tplKey].some((tpl) => shape(tpl).test(text));
      } else {
        const value = k.tpr ? String(pirValue(`${appId}_${k.tpr}`) ?? facts.tp?.[k.tpr] ?? '') : '';
        same = k[tplKey].some((tpl) => fill(tpl, value) === text);
      }
      if (same) { delete c.attrs[attr]; counts.comTexts++; } else counts.comTextsKept++;
    }
  }
}

function additionalAddresses(d, facts, counts) {
  const n = facts?.aac;
  if (!Number.isInteger(n) || n <= 0) return;
  let box = child(d, 'AdditionalAddresses');
  if (!box) {
    box = { name: 'AdditionalAddresses', attrs: {}, children: [] };
    const at = d.children.findIndex((c) => AFTER_ADDITIONAL.has(c.name));
    d.children.splice(at < 0 ? d.children.length : at, 0, box);
  }
  const slots = box.children.filter((c) => c.name === 'Address');
  if (slots.length > n) {
    const drop = new Set(slots.slice(n));
    box.children = box.children.filter((c) => !drop.has(c));
    counts.extraAddressesDropped += drop.size;
  }
  for (let i = slots.length; i < n; i++) { box.children.push({ name: 'Address', attrs: { Name: '' }, children: [] }); counts.extraAddressesAdded++; }
  if (!box.children.length) d.children.splice(d.children.indexOf(box), 1);
}

export function translateInstallation(text, { factsOf, sourceSchema, to }) {
  const counts = emptyCounts();
  const ets5 = sourceSchema <= 20 && to >= 21;
  const tags = sourceSchema <= 22 && to >= 23;
  if (!ets5 && !tags) return { text, changed: false, counts };
  const knx = child(parseXml(text), 'KNX');
  const inst = child(child(child(knx, 'Project'), 'Installations'), 'Installation');
  if (!inst) return { text, changed: false, counts };
  if (tags) {
    const walk = (e) => {
      if ((e.name === 'Space' || e.name === 'BuildingPart') && Object.hasOwn(ETS6_SPACE_TAGS, e.attrs.Usage ?? '')) { e.attrs.Usage = `tag:${ETS6_SPACE_TAGS[e.attrs.Usage]}`; counts.spaceTags++; }
      for (const c of e.children) walk(c);
    };
    for (const l of inst.children) if (l.name === 'Locations') walk(l);
  }
  if (ets5) {
    const ga = child(inst, 'GroupAddresses');
    if (ga && !Object.keys(ga.attrs).length && ga.children.every((c) => c.name === 'GroupRanges' && !Object.keys(c.attrs).length && !c.children.length)) {
      inst.children.splice(inst.children.indexOf(ga), 1);
      counts.emptyGroupAddresses++;
    }
    for (const d of devicesOf(child(inst, 'Topology') ?? inst)) {
      const appId = appIdOfDevice(d);
      const facts = (appId && factsOf?.(appId)) || null;
      moduleArguments(d, facts, counts);
      comTexts(d, facts, appId, counts);
      additionalAddresses(d, facts, counts);
      const box = child(d, 'ComObjectInstanceRefs');
      if (box) {
        const before = box.children.length;
        box.children = box.children.filter((c) => !(c.name === 'ComObjectInstanceRef' && isBare(c)));
        const pos = treeOrder(d);
        if (pos.size && box.children.length > 1) {
          const ordered = box.children.map((c, i) => ({ c, i, k: pos.get(c.attrs.RefId) ?? Infinity })).sort((a, b) => (a.k === b.k ? a.i - b.i : a.k < b.k ? -1 : 1)).map((x) => x.c);
          if (ordered.some((c, i) => c !== box.children[i])) { box.children = ordered; counts.comOrder++; }
        }
        counts.comRefs += before - box.children.length;
        if (!box.children.length && !Object.keys(box.attrs).length) d.children.splice(d.children.indexOf(box), 1);
      }
      const sec = child(d, 'Security');
      if (sec) {
        const a = sec.attrs;
        if (a.SequenceNumber === '0') { delete a.SequenceNumber; delete a.SequenceNumberTimestamp; }
        for (const k of Object.keys(a)) if (/^Loaded.*Hash$/.test(k) && a[k] === '') delete a[k];
        if (!Object.keys(a).length && !sec.children.length) { d.children.splice(d.children.indexOf(sec), 1); counts.security++; }
      }
      const nodes = (e) => { for (const n of e.children) { if (n.name === 'Node' && n.attrs.Text !== undefined) { delete n.attrs.Text; counts.nodeTexts++; } nodes(n); } };
      const got = child(d, 'GroupObjectTree');
      if (got) nodes(got);
    }
  }
  const changed = Object.values(counts).some((v) => v > 0);
  return { text: changed ? writeXml(knx) : text, changed, counts };
}

export const isEmptyBaggagesFile = (name, text) => /(^|\/)Baggages\.xml$/.test(name) && /<Baggages\s*\/>|<Baggages>\s*<\/Baggages>/.test(text) && !/<Baggage[\s>]/.test(text);
