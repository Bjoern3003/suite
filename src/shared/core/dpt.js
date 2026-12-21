
import { parseXml, child, kids } from './xml.js';
import { dptSizeBits } from './dpt-spec.js';
import { ETS_DE_VALUES } from './i18n/de/dpt-values.js';

export const dptLang = (uiLang) => (uiLang === 'en' ? 'en-US' : 'de-DE');

export const dptNumber = (main, sub) => (sub === undefined || sub === null ? String(main) : `${main}.${String(sub).padStart(3, '0')}`);

export function dptParts(id) {
  const m = typeof id === 'string' && /^DPS?T-(\d+)(?:-(\d+))?$/.exec(id);
  return m ? (m[2] === undefined ? [Number(m[1])] : [Number(m[1]), Number(m[2])]) : null;
}

export function compareDpt(a, b) {
  const x = dptParts(a.id) ?? [Infinity];
  const y = dptParts(b.id) ?? [Infinity];
  if (x[0] !== y[0]) return x[0] - y[0];
  return (x[1] ?? -1) - (y[1] ?? -1);
}

function translations(master, lang) {
  const out = new Map();
  for (const l of kids(child(master, 'Languages'), 'Language')) {
    if (l.attrs.Identifier !== lang) continue;
    for (const tu of kids(l, 'TranslationUnit')) {
      for (const te of kids(tu, 'TranslationElement')) {
        if (!te.attrs.RefId) continue;
        for (const t of kids(te, 'Translation')) {
          const key = `${te.attrs.RefId}|${t.attrs.AttributeName}`;
          if (!out.has(key)) out.set(key, t.attrs.Text ?? '');
          if (t.attrs.AttributeName === 'Text' && !out.has(te.attrs.RefId)) out.set(te.attrs.RefId, t.attrs.Text ?? '');
        }
      }
    }
  }
  if (lang === 'de-DE') for (const [k, v] of Object.entries(ETS_DE_VALUES)) if (!out.has(k)) out.set(k, v);
  return out;
}

function formatValues(sub, fields, tr) {
  const items = (child(sub, 'Format')?.children ?? []).map((f) => (f.name === 'RefType' ? fields.get(f.attrs.RefId) : f)).filter(Boolean);
  if (items.length !== 1) return null;
  const f = items[0];
  const tx = (el, attr) => tr.get(`${el.attrs.Id}|${attr}`) ?? (el.attrs[attr] ?? '');
  if (f.name === 'Bit') return [{ value: 0, text: tx(f, 'Cleared') }, { value: 1, text: tx(f, 'Set') }];
  if (f.name === 'Enumeration') {
    const vals = kids(f, 'EnumValue').map((e) => ({ value: Number(e.attrs.Value), text: tx(e, 'Text') })).filter((v) => Number.isInteger(v.value));
    return vals.length ? vals : null;
  }
  return null;
}

export function readDpts(xmlText, { lang = 'de-DE' } = {}) {
  if (typeof xmlText !== 'string' || !xmlText) return [];
  const master = child(child(parseXml(xmlText), 'KNX'), 'MasterData');
  if (!master) return [];
  const tr = translations(master, lang);
  const text = (el) => tr.get(el.attrs.Id) ?? el.attrs.Text ?? '';
  const out = [];
  const fields = new Map();
  for (const t of kids(child(master, 'DatapointTypes'), 'DatapointType')) {
    for (const s of kids(child(t, 'DatapointSubtypes'), 'DatapointSubtype')) for (const f of child(s, 'Format')?.children ?? []) if (f.attrs.Id) fields.set(f.attrs.Id, f);
  }
  for (const t of kids(child(master, 'DatapointTypes'), 'DatapointType')) {
    const main = Number(t.attrs.Number);
    if (!t.attrs.Id || !Number.isInteger(main)) continue;
    const bits = Number(t.attrs.SizeInBit);
    const size = Number.isFinite(bits) ? bits : dptSizeBits(t.attrs.Id);
    out.push({ id: t.attrs.Id, number: dptNumber(main), text: text(t), bits: size });
    for (const s of kids(child(t, 'DatapointSubtypes'), 'DatapointSubtype')) {
      const sub = Number(s.attrs.Number);
      if (!s.attrs.Id || !Number.isInteger(sub)) continue;
      const values = formatValues(s, fields, tr);
      out.push({ id: s.attrs.Id, number: dptNumber(main, sub), text: text(s), bits: size, ...(values && { values }) });
    }
  }
  return out.sort(compareDpt);
}

export function mergeDpts(lists) {
  const byId = new Map();
  for (const list of lists) for (const d of list ?? []) if (!byId.has(d.id)) byId.set(d.id, d);
  return [...byId.values()].sort(compareDpt);
}

export { objectSizeBits } from './dpt-spec.js';

export function dptTree(dpts, { bits = null, keep = [] } = {}) {
  const byId = new Map((dpts ?? []).map((d) => [d.id, d]));
  const kept = keep.filter((k) => typeof k === 'string' && k);
  const shown = new Set((dpts ?? []).filter((d) => bits == null || d.bits === bits).map((d) => d.id));
  for (const k of kept) if (byId.has(k)) shown.add(k);
  const groups = new Map();
  for (const d of dpts ?? []) {
    if (!shown.has(d.id)) continue;
    const p = dptParts(d.id);
    if (!p) continue;
    const g = groups.get(p[0]) ?? { head: null, subs: [] };
    if (p.length === 1) g.head = d;
    else g.subs.push(d);
    groups.set(p[0], g);
  }
  const out = [];
  for (const k of kept) if (!byId.has(k) && !out.some((x) => x.id === k)) out.push({ id: k, number: null, text: null, level: 0 });
  for (const [main, g] of [...groups].sort((a, b) => a[0] - b[0])) {
    const head = g.head ?? byId.get(`DPT-${main}`);
    out.push({ id: g.head ? g.head.id : null, number: String(main), text: head?.text ?? '', level: 0 });
    for (const d of g.subs.sort(compareDpt)) out.push({ id: d.id, number: d.number, text: d.text, level: 1 });
  }
  return out;
}
