
const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr',
  'generator', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'listtable', 'listoverridetable', 'rsidtbl', 'object']);
const RTF_TEXT = { par: '\n', line: '\n', tab: '\t', emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”' };

function cp1252(bytes) {
  try { return new TextDecoder('windows-1252').decode(new Uint8Array(bytes)); } catch { return String.fromCharCode(...bytes); }
}

export const isRtf = (value) => typeof value === 'string' && value.startsWith('{\\rtf');

export function rtfToText(rtf) {
  if (typeof rtf !== 'string' || !rtf.startsWith('{\\rtf')) return rtf ?? '';
  let out = '';
  const stack = [];
  let skip = false;
  let uc = 1;
  let fresh = false;
  let bytes = [];
  const flush = () => { if (bytes.length) { if (!skip) out += cp1252(bytes); bytes = []; } };
  for (let i = 0; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '{') { flush(); stack.push({ skip, uc }); fresh = true; continue; }
    if (c === '}') { flush(); const s = stack.pop(); if (s) ({ skip, uc } = s); fresh = false; continue; }
    if (c === '\r' || c === '\n') continue;
    if (c !== '\\') { flush(); if (!skip) out += c; fresh = false; continue; }
    const n = rtf[i + 1];
    if (n === '\'') {
      const hex = rtf.substr(i + 2, 2);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) bytes.push(parseInt(hex, 16));
      i += 3; fresh = false; continue;
    }
    flush();
    if (n === '*') { skip = true; i += 1; continue; }
    if (n === '\\' || n === '{' || n === '}') { if (!skip) out += n; i += 1; fresh = false; continue; }
    if (n === '~') { if (!skip) out += ' '; i += 1; continue; }
    if (n === '\r' || n === '\n') { if (!skip) out += '\n'; i += 1; continue; }
    const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40));
    if (!m) { i += 1; continue; }
    i += m[0].length;
    const word = m[1];
    if (fresh && RTF_SKIP.has(word)) skip = true;
    fresh = false;
    if (word === 'uc') uc = Number(m[2] ?? 1);
    else if (word === 'u') {
      let code = Number(m[2]);
      if (code < 0) code += 65536;
      if (!skip) out += String.fromCharCode(code);
      for (let k = 0; k < uc && i + 1 < rtf.length; k++) {
        if (rtf[i + 1] === '\\' && rtf[i + 2] === '\'') i += 4; else if (rtf[i + 1] === '{' || rtf[i + 1] === '}') break; else i += 1;
      }
    } else if (!skip && RTF_TEXT[word]) out += RTF_TEXT[word];
  }
  flush();
  return out.trimEnd();
}

export const commentText = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trimEnd();

function rtfChars(line) {
  let out = '';
  for (const ch of line) {
    const code = ch.codePointAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') { out += `\\${ch}`; continue; }
    if (ch === '\t') { out += '\\tab '; continue; }
    if (code < 0x20) continue;
    if (code < 0x7f) { out += ch; continue; }
    const b = CP1252_OF.get(ch);
    if (b !== undefined) { out += `\\'${b.toString(16).padStart(2, '0')}`; continue; }
    for (const unit of ch.length > 1 ? [ch.charCodeAt(0), ch.charCodeAt(1)] : [code]) out += `\\u${unit > 32767 ? unit - 65536 : unit}?`;
  }
  return out;
}

const CP1252_OF = (() => {
  const m = new Map();
  try {
    const dec = new TextDecoder('windows-1252');
    for (let b = 0x80; b <= 0xff; b++) {
      const ch = dec.decode(new Uint8Array([b]));
      const c = ch.charCodeAt(0);
      if (ch.length === 1 && c !== 0xfffd && (c < 0x80 || c > 0x9f)) m.set(ch, b);
    }
  } catch {
    for (let b = 0xa0; b <= 0xff; b++) m.set(String.fromCharCode(b), b);
  }
  return m;
})();

const RTF_FONTS = '{\\rtf1\\ansi\\ansicpg1252\\uc1\\htmautsp\\deff2{\\fonttbl{\\f0\\fcharset0 Times New Roman;}{\\f2\\fcharset0 Segoe UI;}}';
const RTF_COLORS = '\\red0\\green0\\blue0;\\red255\\green255\\blue255;';
const RTF_PARD = '\\loch\\hich\\dbch\\pard\\plain\\ltrpar\\itap0';
const colorEntry = (hex) => `\\red${parseInt(hex.slice(1, 3), 16)}\\green${parseInt(hex.slice(3, 5), 16)}\\blue${parseInt(hex.slice(5, 7), 16)};`;

export function textToRtf(text, { size = 16 } = {}) {
  return docToRtf(textToDoc(text, { size }));
}

const DEFAULT_SIZE = 16;
const RTF_DEFAULT_FS = 24;
const ALIGN_OF = { qc: 'center', qr: 'right', qj: 'justify' };
const Q_OF = { center: 'qc', right: 'qr', justify: 'qj' };
const BULLETS = new Set(['•', '·', '', '', '', '', '', '▪', '■', '◦', 'o', '§', '-', '–', '*']);
const FORMAT_KEYS = ['b', 'i', 'u', 'size', 'color'];

const HEX_RE = /^#[0-9a-f]{6}$/;
const hexColor = (c) => {
  const s = typeof c === 'string' ? c.trim().toLowerCase() : '';
  return HEX_RE.test(s) ? s : null;
};

export function textToDoc(text, { size = DEFAULT_SIZE } = {}) {
  const body = String(text ?? '').replace(/\r\n?/g, '\n');
  return { size, paras: body.split('\n').map((line) => ({ runs: line ? [{ text: line }] : [] })) };
}

export function commentDoc(value, { size = DEFAULT_SIZE } = {}) {
  return isRtf(value) ? rtfToDoc(value) : textToDoc(value ?? '', { size });
}

const runsText = (p) => p.runs.map((r) => r.text).join('');
export const docText = (doc) => commentText((doc?.paras ?? []).map(runsText).join('\n'));
export const commentPlain = (value) => docText(commentDoc(value));
const hasText = (doc) => docText(doc) !== '';

export function storedComment(raw) {
  if (typeof raw !== 'string' || !raw) return undefined;
  return hasText(commentDoc(raw)) ? raw : undefined;
}

export function commentValue(input, { size = DEFAULT_SIZE } = {}) {
  if (!isRtf(input)) return commentText(input);
  const doc = rtfToDoc(input);
  return hasText(doc) ? docToRtf(doc, { size }) : '';
}

export function boundedComment(value, { text: maxText = 10_000, rtf: maxRtf = 1_000_000 } = {}) {
  if (typeof value !== 'string') return '';
  const plain = isRtf(value) ? commentPlain(value) : value;
  if (plain.length <= maxText && (!isRtf(value) || value.length <= maxRtf)) return value;
  return plain.slice(0, maxText);
}

const sameFormat = (a, b) => FORMAT_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));

export function normalizeDoc(doc) {
  const size = Number.isInteger(doc?.size) && doc.size > 0 ? doc.size : DEFAULT_SIZE;
  const paras = (doc?.paras ?? []).map((p) => {
    const runs = [];
    for (const r of p.runs ?? []) {
      const text = String(r.text ?? '').replace(/\r\n?/g, '\n');
      if (!text) continue;
      const out = { text };
      if (r.b) out.b = true;
      if (r.i) out.i = true;
      if (r.u) out.u = true;
      if (Number.isInteger(r.size) && r.size > 0 && r.size !== size) out.size = r.size;
      const color = hexColor(r.color);
      if (color && color !== '#000000') out.color = color;
      const last = runs[runs.length - 1];
      if (last && sameFormat(last, out)) last.text += text;
      else runs.push(out);
    }
    const q = { runs };
    if (p.list === 'bullet') q.list = 'bullet';
    if (Q_OF[p.align]) q.align = p.align;
    return q;
  });
  const split = [];
  for (const p of paras) {
    let cur = { ...p, runs: [] };
    split.push(cur);
    for (const r of p.runs) {
      const parts = r.text.split('\n');
      parts.forEach((t, k) => {
        if (k > 0) { cur = { ...p, runs: [] }; split.push(cur); }
        if (t) cur.runs.push({ ...r, text: t });
      });
    }
  }
  return { size, paras: trimEnd(split) };
}

function trimEnd(paras) {
  const text = paras.map(runsText).join('\n');
  const keep = text.trimEnd().length;
  if (keep === 0) return [];
  if (keep === text.length) return paras;
  const out = [];
  let pos = 0;
  for (let k = 0; k < paras.length; k++) {
    if (k > 0) pos += 1;
    if (pos >= keep) break;
    const runs = [];
    for (const r of paras[k].runs) {
      const t = r.text.slice(0, Math.max(0, keep - pos));
      pos += r.text.length;
      if (t) runs.push({ ...r, text: t });
    }
    out.push({ ...paras[k], runs });
  }
  return out;
}

export function sameDoc(a, b) {
  const flat = (doc) => {
    const n = normalizeDoc(doc);
    if (!n.paras.length) return '[]';
    return JSON.stringify(n.paras.map((p) => [p.list ?? '', p.align ?? '', p.runs.map((r) => [r.text, !!r.b, !!r.i, !!r.u, r.size ?? n.size, r.color ?? ''])]));
  };
  return flat(a) === flat(b);
}

export function docToRtf(doc, { size } = {}) {
  const n = normalizeDoc({ ...doc, size: doc?.size ?? size ?? DEFAULT_SIZE });
  const colors = [];
  for (const p of n.paras) for (const r of p.runs) if (r.color && !colors.includes(r.color)) colors.push(r.color);
  const head = `${RTF_FONTS}{\\colortbl${RTF_COLORS}${colors.map(colorEntry).join('')}}${RTF_PARD}`;
  const open = `${head}{\\lang1031\\fs${n.size}\\f2\\cf0 \\cf0\\ql`;
  if (!n.paras.length) return `${open}}\r\n}`;
  const run = (r) => {
    const fmt = `${r.size ? `\\fs${r.size}` : ''}${r.color ? `\\cf${colors.indexOf(r.color) + 2}` : ''}${r.b ? '\\b' : ''}${r.i ? '\\i' : ''}${r.u ? '\\ul' : ''}`;
    return `{${fmt}\\ltrch ${rtfChars(r.text)}}`;
  };
  const para = (p) => {
    const q = Q_OF[p.align] ?? 'ql';
    const runs = p.runs.length ? p.runs.map(run).join('') : '{\\ltrch }';
    if (p.list === 'bullet') {
      return `{\\f2 {\\pntext \\u8226?\\tab}{\\*\\pn\\pnlvlblt\\pnf2\\pnindent360{\\pntxtb\\u8226?}}${runs}\\li360\\ri0\\sa0\\sb0\\fi-360\\${q}\\par}\r\n`;
    }
    return `{\\f2 ${runs}\\li0\\ri0\\sa0\\sb0\\fi0\\${q}\\par}\r\n`;
  };
  return `${open}${n.paras.map(para).join('')}}\r\n}`;
}

export function rtfToDoc(rtf) {
  if (!isRtf(rtf)) return textToDoc(rtf ?? '');
  const paras = [];
  const colors = [];
  let color = { r: 0, g: 0, b: 0, set: false };
  let st = { skip: false, dest: '', uc: 1, b: false, i: false, u: false, size: RTF_DEFAULT_FS, color: null, align: '', list: false };
  const stack = [];
  let fresh = false;
  let bytes = [];
  let codepage = 'windows-1252';
  let cur = { runs: [], marker: '' };
  let marker = '';
  let lastSize = RTF_DEFAULT_FS;
  const weights = new Map();
  const paraSizes = new Map();

  const decode = (bs) => {
    try { return new TextDecoder(codepage).decode(new Uint8Array(bs)); } catch { return cp1252(bs); }
  };
  const emit = (s) => {
    if (!s || st.skip) return;
    if (st.dest === 'colortbl') {
      for (const ch of s) if (ch === ';') { colors.push(color.set ? `#${[color.r, color.g, color.b].map((x) => x.toString(16).padStart(2, '0')).join('')}` : null); color = { r: 0, g: 0, b: 0, set: false }; }
      return;
    }
    if (st.dest === 'pntext') { marker += s; return; }
    const fmt = { b: st.b, i: st.i, u: st.u, size: st.size, color: st.color === '#000000' ? null : st.color };
    weights.set(st.size, (weights.get(st.size) ?? 0) + s.length);
    const last = cur.runs[cur.runs.length - 1];
    if (last && sameFormat(last, fmt)) last.text += s;
    else cur.runs.push({ text: s, ...fmt });
  };
  const flush = () => { if (bytes.length) { const s = decode(bytes); bytes = []; emit(s); } };
  const endPara = () => {
    paraSizes.set(st.size, (paraSizes.get(st.size) ?? 0) + 1);
    const p = { runs: cur.runs };
    const mk = cur.marker.trim();
    if (mk && BULLETS.has(mk)) p.list = 'bullet';
    else if (mk) p.runs.unshift({ text: cur.marker, b: false, i: false, u: false, size: st.size, color: null });
    else if (st.list) p.list = 'bullet';
    if (st.align) p.align = st.align;
    paras.push(p);
    cur = { runs: [], marker: '' };
  };

  for (let i = 0; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '{') { flush(); stack.push(st); st = { ...st }; fresh = true; continue; }
    if (c === '}') {
      flush();
      const inner = st;
      st = stack.pop() ?? st;
      if (inner.dest === 'pntext' && st.dest !== 'pntext') { cur.marker += marker; marker = ''; }
      fresh = false;
      continue;
    }
    if (c === '\r' || c === '\n') continue;
    if (c !== '\\') {
      if (bytes.length) flush();
      emit(c);
      fresh = false;
      continue;
    }
    const n = rtf[i + 1];
    if (n === '\'') {
      const hex = rtf.substr(i + 2, 2);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) bytes.push(parseInt(hex, 16));
      i += 3;
      fresh = false;
      continue;
    }
    flush();
    if (n === undefined) break;
    if (n === '*') { st.skip = true; i += 1; continue; }
    if (n === '\\' || n === '{' || n === '}') { emit(n); i += 1; fresh = false; continue; }
    if (n === '~') { emit(' '); i += 1; fresh = false; continue; }
    if (n === '_') { emit('-'); i += 1; fresh = false; continue; }
    if (n === '-') { i += 1; continue; }
    if (n === '\r' || n === '\n') { if (!st.skip && !st.dest) endPara(); i += 1; continue; }
    const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40));
    if (!m) { i += 1; continue; }
    i += m[0].length;
    const word = m[1];
    const num = m[2] === undefined ? null : Number(m[2]);
    const on = num !== 0;
    if (fresh) {
      fresh = false;
      if (word === 'colortbl') { st.dest = 'colortbl'; continue; }
      if (word === 'pntext' || word === 'listtext') { st.dest = 'pntext'; marker = ''; continue; }
      if (RTF_SKIP.has(word) || word === 'pn' || word === 'fldinst') { st.skip = true; continue; }
    }
    if (st.dest === 'colortbl') {
      if (word === 'red' || word === 'green' || word === 'blue') { color[word[0] === 'r' ? 'r' : word[0] === 'g' ? 'g' : 'b'] = Math.max(0, Math.min(255, num ?? 0)); color.set = true; }
      continue;
    }
    switch (word) {
      case 'ansicpg': if (num) codepage = `windows-${num}`; break;
      case 'uc': st.uc = num ?? 1; break;
      case 'u': {
        let code = num ?? 0;
        if (code < 0) code += 65536;
        emit(String.fromCharCode(code));
        for (let k = 0; k < st.uc && i + 1 < rtf.length; k++) {
          if (rtf[i + 1] === '\\' && rtf[i + 2] === '\'') i += 4; else if (rtf[i + 1] === '{' || rtf[i + 1] === '}' || rtf[i + 1] === '\\') break; else i += 1;
        }
        break;
      }
      case 'b': st.b = on; break;
      case 'i': st.i = on; break;
      case 'ul': case 'uld': case 'uldash': case 'uldashd': case 'uldashdd': case 'uldb': case 'ulhwave': case 'ulldash': case 'ulth': case 'ulthd':
      case 'ulthdash': case 'ulthdashd': case 'ulthdashdd': case 'ulthldash': case 'ululdbwave': case 'ulw': case 'ulwave':
        st.u = on; break;
      case 'ulnone': st.u = false; break;
      case 'fs': if (num > 0) { st.size = num; if (!st.skip) lastSize = num; } break;
      case 'cf': st.color = num ? (colors[num] ?? null) : (colors[0] ?? null); break;
      case 'plain': st.b = false; st.i = false; st.u = false; st.size = RTF_DEFAULT_FS; st.color = null; break;
      case 'pard': st.align = ''; st.list = false; break;
      case 'ql': st.align = ''; break;
      case 'qc': case 'qr': case 'qj': st.align = ALIGN_OF[word]; break;
      case 'ls': case 'pnlvlblt': st.list = true; break;
      case 'par': case 'line': case 'row': case 'sect': case 'page':
        if (!st.skip && st.dest !== 'pntext') endPara();
        break;
      case 'tab': case 'cell': case 'nestcell': emit('\t'); break;
      default:
        if (RTF_TEXT[word]) emit(RTF_TEXT[word]);
    }
  }
  flush();
  if (cur.runs.some((r) => r.text) || cur.marker.trim()) endPara();
  const most = (m) => { let best = -1; let out = null; for (const [k, n] of m) if (n > best) { best = n; out = k; } return out; };
  const base = most(paraSizes) ?? most(weights) ?? lastSize;
  return {
    size: base,
    paras: paras.map((p) => {
      const runs = [];
      for (const r of p.runs) {
        if (!r.text) continue;
        const o = { text: r.text };
        if (r.b) o.b = true;
        if (r.i) o.i = true;
        if (r.u) o.u = true;
        if (r.size !== base) o.size = r.size;
        if (r.color && r.color !== '#000000') o.color = r.color;
        const last = runs[runs.length - 1];
        if (last && sameFormat(last, o)) last.text += o.text;
        else runs.push(o);
      }
      return { ...p, runs };
    }),
  };
}
