import { ConvertError, withApplication } from './errors.js';
import { parseXml, child, writeXml } from './xml.js';
import { computeApplicationProgramHash } from './apphash.js';
import { computeProductHash, computeHardware2ProgramHash } from './hash.js';

const SCHEMA = 11;
const ID_ATTRS = new Map(Object.entries({
  ApplicationProgram: ['Id'], AbsoluteSegment: ['Id'], RelativeSegment: ['Id'], ParameterType: ['Id'], Enumeration: ['Id'],
  Parameter: ['Id', 'ParameterType'], Memory: ['CodeSegment'], ParameterRef: ['Id', 'RefId'], ParameterCalculation: ['Id'],
  ParameterRefRef: ['RefId'], ComObjectTable: ['CodeSegment'], ComObject: ['Id'], ComObjectRef: ['Id', 'RefId'], AddressTable: ['CodeSegment'],
  AssociationTable: ['CodeSegment'], Fixup: ['CodeSegment'], BinaryData: ['Id'], ExcludeMemory: ['CodeSegment'], ParameterSeparator: ['Id'],
  choose: ['ParamRefId'], BinaryDataRef: ['RefId'], Assign: ['TargetParamRefRef', 'SourceParamRefRef'], Channel: ['Id'], ComObjectRefRef: ['RefId'],
  ParameterBlock: ['Id', 'ParamRefId'], ParameterBlockRename: ['Id', 'RefId'], TranslationUnit: ['RefId'], TranslationElement: ['RefId'],
}));
const ID_PREFIX = 21;
const H2P_ID = /^(.*_HP-)([0-9A-Fa-f]{4}-[0-9A-Fa-f]{2})-([0-9A-Fa-f]{4})((?:-O[0-9A-Fa-f]{4})?)(?:-([0-9A-Fa-f]{4}-[0-9A-Fa-f]{2})-([0-9A-Fa-f]{4})((?:-O[0-9A-Fa-f]{4})?))?$/;

const walk = (e, fn) => { fn(e); for (const c of e.children) walk(c, fn); };
const baseName = (n) => n.slice(Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\')) + 1);
const dirOf = (n) => n.slice(0, n.length - baseName(n).length);
const write = (knx) => writeXml(knx, { crlf: true });
const firstApp = (knx) => { let ap = null; walk(knx, (e) => { if (!ap && e.name === 'ApplicationProgram') ap = e; }); return ap; };
const appPart = (id) => id.slice(id.indexOf('_A-') + 3);

export function rehash11({ files, names, known = null }) {
  const out = { ...files };
  const notes = [];
  const appIdMap = {};
  const appHashes = new Map();
  const renamed = new Map();
  const hashed = new Set();
  for (const n of names) {
    const text = out[n];
    if (!text.includes('<ApplicationProgram ')) continue;
    let r;
    try { r = computeApplicationProgramHash(text, { schema: SCHEMA }); } catch (e) {
      if (!(e instanceof ConvertError)) throw e;
      throw withApplication(e, n, /<ApplicationProgram\s[^>]*?\sId="([^"]*)"/.exec(text)?.[1]);
    }
    const knx = child(parseXml(text), 'KNX');
    const ap = firstApp(knx);
    const oldId = ap?.attrs.Id;
    if (!oldId || oldId.length < ID_PREFIX) continue;
    const newId = `${oldId.slice(0, 17)}${r.fingerprint}${oldId.slice(ID_PREFIX)}`;
    const oldPre = oldId.slice(0, ID_PREFIX);
    const newPre = newId.slice(0, ID_PREFIX);
    if (newId !== oldId) {
      walk(knx, (e) => {
        const attrs = ID_ATTRS.get(e.name);
        if (!attrs) return;
        for (const a of attrs) { const v = e.attrs[a]; if (v !== undefined && v.startsWith(oldPre)) e.attrs[a] = newPre + v.slice(ID_PREFIX); }
      });
      appIdMap[oldId] = newId;
    }
    ap.attrs.Hash = r.hash;
    appHashes.set(newId, r.hash);
    out[n] = write(knx);
    hashed.add(n);
    notes.push({ code: 'applicationProgramHashComputed', file: n, params: { count: 1 } });
    const nn = `${dirOf(n)}${newId}.xml`;
    if (nn !== n && !(nn in out)) {
      const t = out[n];
      delete out[n];
      out[nn] = t;
      renamed.set(n, nn);
    }
  }
  const nameOf = (n) => renamed.get(n) ?? n;
  const newNames = names.map(nameOf);
  const refMap = { ...appIdMap };
  for (const [oldId, k] of known ?? []) {
    if (!k.mid) continue;
    if (k.mid.id !== oldId) refMap[oldId] = k.mid.id;
    appHashes.set(k.mid.id, k.fromHash ?? k.hash);
  }
  const h2pMap = {};
  const h2pCounts = new Map();
  const productCounts = new Map();
  for (const n of newNames) {
    const text = out[n];
    if (!text.includes('<Hardware2Program ') && !text.includes('<Product ')) continue;
    const knx = child(parseXml(text), 'KNX');
    let prod = 0;
    let h2pCount = 0;
    const seen = new Set();
    walk(knx, (hw) => {
      if (hw.name !== 'Hardware' || hw.attrs.Id === undefined) return;
      const h2ps = child(hw, 'Hardware2Programs');
      for (const h2p of h2ps?.children.filter((c) => c.name === 'Hardware2Program') ?? []) {
        const refs = h2p.children.filter((c) => c.name === 'ApplicationProgramRef');
        let id = h2p.attrs.Id;
        const m = id !== undefined ? H2P_ID.exec(id) : null;
        refs.forEach((ref, i) => {
          const to = refMap[ref.attrs.RefId];
          if (!to) return;
          if (m && i < 2 && m[3 + 3 * i] !== undefined) m[3 + 3 * i] = to.slice(17, ID_PREFIX);
          else if (id !== undefined) id = id.split(appPart(ref.attrs.RefId)).join(appPart(to));
          ref.attrs.RefId = to;
        });
        if (m) id = `${m[1]}${m[2]}-${m[3]}${m[4]}${m[5] !== undefined ? `-${m[5]}-${m[6]}${m[7]}` : ''}`;
        if (id !== undefined && id !== h2p.attrs.Id) { h2pMap[h2p.attrs.Id] = id; h2p.attrs.Id = id; }
        const hashes = refs.map((r) => appHashes.get(r.attrs.RefId));
        if (h2p.attrs.Hash !== undefined && refs.length && hashes.every((h) => h !== undefined)) {
          try { h2p.attrs.Hash = computeHardware2ProgramHash(hw.attrs, h2p.attrs, refs.map((r, i) => ({ refId: r.attrs.RefId, applicationProgramHash: hashes[i] })), { schema: SCHEMA }); } catch (e) {
            if (!(e instanceof ConvertError)) throw e;
            throw withApplication(e, n, e.details.refId);
          }
          h2pCount++;
        } else if (h2p.attrs.Hash !== undefined && !refs.length) {
          h2p.attrs.Hash = computeHardware2ProgramHash(hw.attrs, h2p.attrs, [], { schema: SCHEMA });
          h2pCount++;
        }
      }
      if (h2ps) {
        h2ps.children = h2ps.children.filter((c) => c.name !== 'Hardware2Program' || !(seen.has(c.attrs.Id) || !seen.add(c.attrs.Id)));
      }
      for (const p of child(hw, 'Products')?.children.filter((c) => c.name === 'Product') ?? []) {
        if (p.attrs.Hash === undefined) continue;
        p.attrs.Hash = computeProductHash(hw.attrs, p.attrs, { schema: SCHEMA });
        prod++;
      }
    });
    out[n] = write(knx);
    if (prod) productCounts.set(n, prod);
    if (h2pCount) h2pCounts.set(n, h2pCount);
  }
  Object.assign(appIdMap, h2pMap);
  const pei0000 = (id) => id.replace(/(_HP-[0-9A-F]{4}-[0-9A-F]{2}-[0-9A-F]{4}(?:-O[0-9A-F]{4})?-[0-9A-F]{4}-[0-9A-F]{2}-)[0-9A-F]{4}/i, '$10000');
  for (const n of newNames) {
    const text = out[n];
    if (!text.includes('<CatalogItem ')) continue;
    const knx = child(parseXml(text), 'KNX');
    const ciMap = new Map();
    const seen = new Set();
    walk(knx, (e) => {
      if (e.name !== 'CatalogItem') return;
      const oldH2p = e.attrs.Hardware2ProgramRefId;
      const newH2p = oldH2p !== undefined ? h2pMap[oldH2p] : undefined;
      if (newH2p === undefined) return;
      e.attrs.Hardware2ProgramRefId = newH2p;
      const id = e.attrs.Id;
      const at = id?.indexOf('_CI-') ?? -1;
      if (at > 0) {
        const pre = id.slice(0, at);
        if (pre === oldH2p || pre === pei0000(oldH2p)) {
          const nid = newH2p + id.slice(at);
          ciMap.set(id, nid);
          e.attrs.Id = nid;
        }
      }
    });
    walk(knx, (e) => {
      if ((e.name === 'TranslationUnit' || e.name === 'TranslationElement') && ciMap.has(e.attrs.RefId)) e.attrs.RefId = ciMap.get(e.attrs.RefId);
      if (e.children.some((c) => c.name === 'CatalogItem')) {
        e.children = e.children.filter((c) => c.name !== 'CatalogItem' || !(seen.has(c.attrs.Id) || !seen.add(c.attrs.Id)));
      }
    });
    out[n] = write(knx);
  }
  return { files: out, renamed, changedNames: new Set(newNames), appIdMap, notes, hashed, h2pCounts, productCounts };
}
