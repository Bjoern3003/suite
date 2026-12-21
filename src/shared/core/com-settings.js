
import { N_ } from './i18n.js';
import { unpadIds } from './id-zeros.js';
import { objectSizeBits, dptFitsBits } from './dpt-spec.js';
import { fmt } from './logic.js';

export const COM_FLAGS = { c: 'CommunicationFlag', r: 'ReadFlag', w: 'WriteFlag', t: 'TransmitFlag', u: 'UpdateFlag', i: 'ReadOnInitFlag' };
export const FLAG_KEYS = Object.keys(COM_FLAGS);
const FLAG_NAMES = { c: N_('Kommunikation'), r: N_('Lesen'), w: N_('Schreiben'), t: N_('Übertragen'), u: N_('Aktualisieren'), i: N_('Lesen bei Init') };
export const PRIORITIES = ['Low', 'High', 'Alert'];
const TEXT_ATTRS = { description: 'Description' };
export const COM_DERIVED_ATTRS = ['Text', 'FunctionText'];
export const COM_ATTR_ORDER = ['Id', 'RefId', 'Text', 'FunctionText', 'Priority', 'ReadFlag', 'WriteFlag', 'CommunicationFlag', 'TransmitFlag',
  'UpdateFlag', 'ReadOnInitFlag', 'DatapointType', 'Description', 'ChannelId', 'Links', 'Acknowledges', 'Context'];
export const COM_SETTING_ATTRS = new Set(['Text', 'FunctionText', 'Description', 'DatapointType', 'Priority', ...Object.values(COM_FLAGS)]);
export const COM_TEXT_MAX = { description: 10_000 };
export const COM_DPT_RE = /^(DPT-\d{1,5}|DPST-\d{1,5}-\d{1,5})( (DPT-\d{1,5}|DPST-\d{1,5}-\d{1,5}))*$/;

export function comSettingsOfAttrs(attrs) {
  const out = {};
  for (const [k, a] of Object.entries(TEXT_ATTRS)) if (typeof attrs?.[a] === 'string') out[k] = attrs[a];
  const dpt = attrs?.DatapointType;
  if (typeof dpt === 'string' && COM_DPT_RE.test(dpt)) out.dpt = dpt;
  if (PRIORITIES.includes(attrs?.Priority)) out.priority = attrs.Priority;
  const flags = {};
  for (const [k, a] of Object.entries(COM_FLAGS)) if (attrs?.[a] === 'Enabled' || attrs?.[a] === 'Disabled') flags[k] = attrs[a] === 'Enabled';
  if (Object.keys(flags).length) out.flags = flags;
  return Object.keys(out).length ? out : null;
}

export function comSettingsAttrs(s) {
  const out = {};
  for (const [k, a] of Object.entries(TEXT_ATTRS)) if (typeof s?.[k] === 'string') out[a] = s[k];
  if (s?.dpt) out.DatapointType = s.dpt;
  if (s?.priority) out.Priority = s.priority;
  for (const [k, a] of Object.entries(COM_FLAGS)) if (typeof s?.flags?.[k] === 'boolean') out[a] = s.flags[k] ? 'Enabled' : 'Disabled';
  return out;
}

export function orderComAttrs(attrs) {
  const out = {};
  for (const k of COM_ATTR_ORDER) if (attrs[k] !== undefined && attrs[k] !== null) out[k] = attrs[k];
  for (const [k, v] of Object.entries(attrs)) if (!(k in out) && v !== undefined && v !== null) out[k] = v;
  return out;
}

export function comSettingsOf(instances) {
  const out = {};
  for (const c of instances ?? []) {
    const s = comSettingsOfAttrs(c.attrs);
    if (!s || !c.ref) continue;
    const key = unpadIds(c.ref);
    out[key] = mergeSettings(s, out[key]);
  }
  return out;
}
function mergeSettings(next, first) {
  if (!first) return next;
  const flags = { ...next.flags, ...first.flags };
  return { ...next, ...first, ...(Object.keys(flags).length ? { flags } : {}) };
}

export function sameComSettings(a, b) {
  const x = comSettingsAttrs(a);
  const y = comSettingsAttrs(b);
  const kx = Object.keys(x);
  return kx.length === Object.keys(y).length && kx.every((k) => x[k] === y[k]);
}
export function sameComs(a, b) {
  const refs = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...refs].every((r) => sameComSettings(a?.[r], b?.[r]));
}

export function comRef(appId, id) {
  const s = typeof id === 'string' ? id : id?.id;
  const pre = `${appId}_`;
  return typeof s === 'string' && s.startsWith(pre) ? unpadIds(s.slice(pre.length)) : null;
}

export const comName = (model, values, com) => fmt(model, values, com?.text, com?.tpr);
export const comFunctionText = (model, values, com) => fmt(model, values, com?.fn, com?.tpr);

export function effectiveCom(com, s) {
  if (!com) return com;
  const own = { desc: false, dpt: false, prio: false, flags: {} };
  if (!s) return { ...com, own };
  const out = { ...com, flags: { ...com.flags }, own };
  if (typeof s.description === 'string') { out.desc = s.description; own.desc = true; }
  if (s.dpt) { out.dpt = s.dpt; own.dpt = true; }
  if (s.priority) { out.prio = s.priority; own.prio = true; }
  for (const k of FLAG_KEYS) if (typeof s.flags?.[k] === 'boolean') { out.flags[k] = s.flags[k]; own.flags[k] = true; }
  return out;
}
const dptSet = (d) => (d ?? '').split(/\s+/).filter(Boolean).sort().join(' ');
export function changedComFields(app, eff) {
  const out = new Set();
  if (!app || !eff) return out;
  for (const k of FLAG_KEYS) if (!!eff.flags?.[k] !== !!app.flags?.[k]) out.add(k);
  if (dptSet(eff.dpt) !== dptSet(app.dpt)) out.add('dpt');
  if ((eff.prio || 'Low') !== (app.prio || 'Low')) out.add('prio');
  return out;
}
export const hasComSettings = (s) => Object.keys(comSettingsAttrs(s)).length > 0;

export function applyComPatch(cur, patch, def = null) {
  if (patch?.reset) return null;
  const out = { ...(cur ?? {}), flags: { ...(cur?.flags ?? {}) } };
  for (const k of Object.keys(TEXT_ATTRS)) {
    if (patch[k] === null) delete out[k];
    else if (typeof patch[k] === 'string') out[k] = patch[k];
  }
  if (patch.dpt === null || (patch.dpt && def && patch.dpt === (def.dpt ?? ''))) delete out.dpt;
  else if (patch.dpt) out.dpt = patch.dpt;
  if (patch.priority === null || (patch.priority && def && patch.priority === (def.prio || 'Low'))) delete out.priority;
  else if (patch.priority) out.priority = patch.priority;
  for (const [k, v] of Object.entries(patch.flags ?? {})) {
    if (v === null || (def && v === !!def.flags?.[k])) delete out.flags[k];
    else out.flags[k] = v;
  }
  if (!Object.keys(out.flags).length) delete out.flags;
  return hasComSettings(out) ? out : null;
}

export function checkComPatch(body, { dpts = null, com = null, dptBits = null, own = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: N_('Ungültige Einstellungen des Kommunikationsobjekts.') };
  const patch = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'reset') {
      if (v !== true) return { error: N_('reset muss ja sein.') };
      patch.reset = true;
    } else if (k in TEXT_ATTRS) {
      if (v !== null && typeof v !== 'string') return { error: N_('Text des Kommunikationsobjekts muss ein Text sein.') };
      if (typeof v === 'string' && v.length > COM_TEXT_MAX[k]) return { error: N_('Text des Kommunikationsobjekts ist zu lang (höchstens {max} Zeichen).'), params: { max: COM_TEXT_MAX[k] } };
      if (typeof v === 'string' && /[\0-\x08\x0B\x0C\x0E-\x1F]/.test(v)) return { error: N_('Text des Kommunikationsobjekts enthält Steuerzeichen.') };
      patch[k] = v;
    } else if (k === 'dpt') {
      if (v !== null && (typeof v !== 'string' || !COM_DPT_RE.test(v))) return { error: N_('Ungültiger Datentyp.') };
      if (v && dpts?.size) {
        const bad = v.split(' ').find((x) => !dpts.has(x));
        if (bad) return { error: N_('Unbekannter Datentyp „{dpt}“.'), params: { dpt: bad } };
      }
      const bits = dptBits && com ? objectSizeBits(com.size) : null;
      if (v && bits) {
        const allowed = new Set([com.dpt, own].filter(Boolean).flatMap((x) => x.split(' ')));
        const odd = v.split(' ').find((x) => !allowed.has(x) && !dptFitsBits(x, bits, dptBits));
        if (odd) return { error: N_('Der Datentyp „{dpt}“ passt nicht zur Objektgröße des Kommunikationsobjekts ({bits} Bit).'), params: { dpt: odd, bits }, code: 'dptSize' };
      }
      patch.dpt = v;
    } else if (k === 'priority') {
      if (v !== null && !PRIORITIES.includes(v)) return { error: N_('Ungültige Priorität (Low, High oder Alert).') };
      patch.priority = v;
    } else if (k === 'flags') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: N_('Ungültige Flags.') };
      const flags = {};
      for (const [f, on] of Object.entries(v)) {
        if (!FLAG_KEYS.includes(f)) return { error: N_('Unbekanntes Flag „{flag}“.'), params: { flag: f } };
        if (on !== null && typeof on !== 'boolean') return { error: N_('Flags müssen ja oder nein sein.') };
        if (on !== null && com?.locked?.[f] && on !== !!com.flags?.[f]) {
          return { error: N_('Das Flag „{flag}“ ist in der Applikation gesperrt.'), params: { flag: { text: FLAG_NAMES[f] } } };
        }
        flags[f] = on;
      }
      patch.flags = flags;
    } else return { error: N_('Unbekannte Einstellung „{key}“.'), params: { key: k } };
  }
  return { patch };
}
