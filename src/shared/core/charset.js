import { N_, format } from './i18n.js';
import { HIGH_HALF } from './charset-data.js';

export const DEFAULT_CHARSET = 'utf-8';
export const ETS_CHARSET_IDS = ['us-ascii', 'iso-8859-1', 'iso-8859-2', 'iso-8859-3', 'iso-8859-4', 'iso-8859-5', 'iso-8859-6', 'iso-8859-7',
  'iso-8859-8', 'iso-8859-9', 'iso-8859-10', 'iso-8859-13', 'iso-8859-15', 'utf-8'];
export const CHARSET_IDS = [...ETS_CHARSET_IDS.slice(0, -1), 'windows-1252', 'utf-8'];
export const isCharset = (cs) => CHARSET_IDS.includes(cs);
export const isSettingCharset = (cs) => ETS_CHARSET_IDS.includes(cs);

const LABELS = { 'us-ascii': 'US-ASCII', 'windows-1252': 'Windows-1252', 'utf-8': 'UTF-8' };
export const charsetLabel = (cs) => LABELS[cs] ?? (/^iso-8859-\d+$/.test(cs) ? cs.toUpperCase().replace('ISO-8859-', 'ISO 8859-') : String(cs ?? '').toUpperCase());

export const CHARSET_SOURCE_TEXT = {
  applikation: N_('{charset} (Vorgabe der Applikation)'),
  projekt: N_('{charset} (Zeichensatz des Projekts)'),
  einstellung: N_('{charset} (Einstellung)'),
  windows: N_('{charset} (Windows-ANSI-Codepage)'),
};

export const SELECTOR = {
  USE_TEXT_ENCODING: 'UseTextParameterEncodingCodePage',
  USE_PROJECT: 'UseProjectCodePage',
  USE_WINDOWS_ANSI: 'UseWindowsAnsiCodePage',
};
export const WINDOWS_ANSI_CHARSET = 'windows-1252';

export function projectCharset(project, fallback) {
  if (isCharset(project?.charset)) return project.charset;
  return isSettingCharset(fallback) ? fallback : DEFAULT_CHARSET;
}

export function effectiveCharset(model, { project = null, setting } = {}) {
  const sel = model?.textEncodingSelector || SELECTOR.USE_TEXT_ENCODING;
  if (sel === SELECTOR.USE_WINDOWS_ANSI) return { charset: WINDOWS_ANSI_CHARSET, source: 'windows' };
  if (sel !== SELECTOR.USE_PROJECT && model?.textEncoding) return { charset: model.textEncoding, source: 'applikation' };
  if (project) return { charset: projectCharset(project, setting), source: 'projekt' };
  return { charset: isSettingCharset(setting) ? setting : DEFAULT_CHARSET, source: 'einstellung' };
}

export const charsetText = ({ charset, source }, t = format) => t(CHARSET_SOURCE_TEXT[source] ?? '{charset}', { charset: charsetLabel(charset) });

const LATIN9 = { '€': 0xa4, 'Š': 0xa6, 'š': 0xa8, 'Ž': 0xb4, 'ž': 0xb8, 'Œ': 0xbc, 'œ': 0xbd, 'Ÿ': 0xbe };
const LATIN9_FREE = new Set([0xa4, 0xa6, 0xa8, 0xb4, 0xb8, 0xbc, 0xbd, 0xbe]);
const CP1252 = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c,
  'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c,
  'ž': 0x9e, 'Ÿ': 0x9f };

const C1 = Array.from({ length: 32 }, (_, i) => String.fromCharCode(0x80 + i)).join('');
const HIGH = Object.fromEntries(Object.entries(HIGH_HALF).map(([id, chars]) => [id, C1 + chars]));
const REVERSE = Object.fromEntries(Object.entries(HIGH).map(([id, chars]) => [id, new Map([...chars].map((ch, i) => [ch, 0x80 + i]).filter(([ch]) => ch !== '\ufffd'))]));

export function charByte(ch, charset) {
  const c = ch.codePointAt(0);
  if (c < 0x80) return c;
  if (charset === 'us-ascii') return null;
  if (REVERSE[charset]) return REVERSE[charset].get(ch) ?? null;
  if (charset === 'iso-8859-15') return LATIN9[ch] ?? (c < 256 && !LATIN9_FREE.has(c) ? c : null);
  if (charset === 'windows-1252') return CP1252[ch] ?? (c < 256 && (c < 0x80 || c > 0x9f) ? c : null);
  return c < 256 ? c : null;
}

export function byteChar(b, charset) {
  if (b < 0x80) return String.fromCharCode(b);
  if (charset === 'us-ascii') return '\ufffd';
  if (HIGH[charset]) return HIGH[charset][b - 0x80] ?? '\ufffd';
  const map = charset === 'iso-8859-15' ? LATIN9 : charset === 'windows-1252' ? CP1252 : null;
  const hit = map && Object.keys(map).find((ch) => map[ch] === b);
  return hit ?? String.fromCharCode(b);
}

export function textBytes(text, charset) {
  const s = String(text ?? '');
  if (charset === 'utf-8') return { bytes: new TextEncoder().encode(s).length, invalid: null };
  let bytes = 0;
  let invalid = null;
  for (const ch of s) {
    bytes++;
    if (invalid === null && charByte(ch, charset) === null) invalid = ch;
  }
  return { bytes, invalid };
}

export function paramStored(model, ref) {
  const p = model?.params?.[ref];
  if (!p || !model.memParams) return true;
  return !!model.memParams[p.pid];
}

export const zeroTerminated = (model) => /^(true|1)$/i.test(model?.options?.TextParameterZeroTerminate ?? '');

export function textFit(text, maxBytes, charset, { stored = true, zeroTerminate = false } = {}) {
  const { bytes, invalid } = stored ? textBytes(text, charset) : { bytes: [...String(text ?? '')].length, invalid: null };
  const max = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - (zeroTerminate ? 1 : 0)) : null;
  return { bytes, max, overflow: max !== null && bytes > max, invalid };
}

export function textWarning(text, maxBytes, charset, { t = format, label = charsetLabel(charset), stored = true, zeroTerminate = false } = {}) {
  const fit = textFit(text, maxBytes, charset, { stored, zeroTerminate });
  const out = [];
  if (fit.overflow && !stored) out.push(t('passt nicht ins Parameterfeld: {used} von {max} Zeichen', { used: fit.bytes, max: fit.max }));
  else if (fit.overflow) out.push(t('passt nicht ins Parameterfeld: {used} von {max} Byte, {charset}', { used: fit.bytes, max: fit.max, charset: label }));
  if (fit.invalid !== null) out.push(t('Zeichen „{char}“ ist im Zeichensatz {charset} nicht darstellbar (im Speicher „?“)', { char: fit.invalid, charset: label }));
  return out.length ? out.join('\n') : null;
}

const FLAGS = { i: 'i', m: 'm', s: 's' };
export function netRegex(pattern) {
  let src = String(pattern ?? '');
  let flags = '';
  const lead = /^\(\?([a-z]+)\)/.exec(src);
  if (lead) {
    for (const c of lead[1]) {
      if (c === 'x' || c === 'n') return null;
      if (!FLAGS[c]) return null;
      if (!flags.includes(c)) flags += FLAGS[c];
    }
    src = src.slice(lead[0].length);
  }
  src = src.replace(/[\\](.)/gs, (m, c) => (c === 'A' ? '^' : c === 'z' || c === 'Z' ? '$' : m));
  for (const extra of ['u', '']) {
    try { return new RegExp(src, flags + extra); } catch { }
  }
  return null;
}

export const typeMessage = (model, type) => (type?.errRef ? model?.messages?.find((m) => m.id === type.errRef)?.text ?? '' : '');

export function patternError(type, text, model, fallback) {
  if (!type?.pattern) return '';
  const re = netRegex(type.pattern);
  if (!re || re.test(String(text ?? ''))) return '';
  return typeMessage(model, type) || fallback;
}
