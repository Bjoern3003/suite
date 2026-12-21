
import { N_ } from './i18n.js';
import { instantiate } from './instances.js';

const NOT_WORD = '(?<![A-Za-z0-9ÄÖÜäöüß])';
const END = '(?![A-Za-z0-9ÄÖÜäöüß])';
const STRONG = /pass+w[oöa]r[dt]|passwd|passphrase|kennwort|geheimzahl|(?<![A-Za-z])pwd(?![a-z])|(?<![A-Za-z])secret|(?<![A-Za-z])token(?![a-z])|ssid|(?<![A-Za-z])psk(?![a-z])/i;
const PIN = new RegExp(`${NOT_WORD}pin[ _-]?(?:code|kode|nummer|number)${END}|${NOT_WORD}pincode${END}`, 'i');
const CONTEXT = 'api|aes|security|sicherheits?|netzwerk|network|wlan|wifi|master|ger[aä]te|device|encryption|verschl[uü]sselung|funk|radio|auth\\w*|lizenz|licen[cs]e|mqtt|wpa\\d?';
const KEY = new RegExp(`(?:${CONTEXT})[ _-]?(?:key|schl[uü]ssel)${END}`, 'i');
const VALUE_KINDS = new Set(['text', 'number']);

export const SECRET_KINDS = VALUE_KINDS;

export function isSecretParam(param, type) {
  if (!VALUE_KINDS.has(type?.kind)) return false;
  for (const s of [param?.name, param?.text]) {
    if (typeof s !== 'string' || !s) continue;
    if (STRONG.test(s) || PIN.test(s) || KEY.test(s)) return true;
  }
  return false;
}

export function secretRefs(model) {
  const out = [];
  for (const [ref, p] of Object.entries(model?.params ?? {})) if (isSecretParam(p, model.types?.[p.type])) out.push(ref);
  return out;
}

export function maskSecretValues(model, values) {
  if (!model || !values) return { values: values ?? {}, count: 0 };
  const out = { ...values };
  let count = 0;
  for (const ref of secretRefs(model)) {
    if (!Object.hasOwn(out, ref)) continue;
    const std = String(model.params[ref].value ?? '');
    if (String(out[ref] ?? '') !== std) count += 1;
    delete out[ref];
  }
  return { values: out, count };
}

export function maskShareStates(devices, states, model) {
  const out = new Map(states);
  let count = 0;
  for (const dev of devices ?? []) {
    const t = dev.appId ? model(dev) : null;
    const m = t?.template ? instantiate(t, states.get(dev.id) ?? {}) : t;
    const r = maskSecretValues(m, states.get(dev.id));
    out.set(dev.id, r.values);
    count += r.count;
  }
  return { states: out, count };
}

export function secretWarning(count) {
  const text = count === 1
    ? N_('1 geheimer Parameterwert (Passwort, PIN, Schlüssel, WLAN-Zugang) steht im Auszug auf dem Standardwert.')
    : N_('{count} geheime Parameterwerte (Passwörter, PIN, Schlüssel, WLAN-Zugang) stehen im Auszug auf dem Standardwert.');
  return { code: 'shareSecrets', text, params: { count } };
}
