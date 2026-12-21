import { parseXml, child, xmlLines, escapeAttr, escapeText, TAG_RE, SPECIAL, specialKind, ATTR_RE, contentText, blank, tooDeep, ATTR_SPACE, decode, XML_MAX_DEPTH } from './xml.js';

export const DROP = Symbol('drop');
export const WINDOW = Symbol('window');

export class StreamUnsupported extends Error {
  constructor(reason) { super(`Streaming nicht möglich: ${reason}`); this.reason = reason; }
}

const CHUNK_LINES = 4096;

const READ_PIECE = 1 << 22;
function pieceSource(input) {
  if (typeof input === 'string') { let done = false; return () => { if (done) return null; done = true; return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; }; }
  const list = Array.isArray(input) ? input : [input];
  const dec = new TextDecoder('utf-8');
  let i = 0;
  let off = 0;
  return () => {
    while (i < list.length) {
      const b = list[i];
      if (off >= b.length) { i++; off = 0; continue; }
      const end = Math.min(b.length, off + READ_PIECE);
      const p = dec.decode(b.subarray(off, end), { stream: true });
      off = end;
      return p;
    }
    return null;
  };
}
const encoder = new TextEncoder();

export function streamRewrite(input, handler, { crlf = true, collapse = false, rawTab = false, normalizeAttrSpace = false, bom = true, dry = false, output = 'string', cutMin = READ_PIECE } = {}) {
  const pull = pieceSource(input);
  let text = '';
  let eof = false;
  let pin = -1;
  const re = new RegExp(TAG_RE.source, 'g');
  const chunks = [];
  let buf = [];
  const bytes = output === 'buffers';
  const flushChunk = () => { const s = buf.join('\r\n'); buf = []; chunks.push(bytes ? encoder.encode(chunks.length ? s + '\r\n' : (bom ? '﻿' : '') + '<?xml version="1.0" encoding="utf-8"?>\r\n' + s + '\r\n') : s); };
  const emit = dry ? () => {} : (line) => { buf.push(line); if (buf.length >= CHUNK_LINES) flushChunk(); };
  const txt = (v) => { const e = escapeText(v); return crlf && e.indexOf('\n') >= 0 ? e.replace(/\n/g, '\r\n') : e; };
  const blankText = (t) => collapse && /^[ \t\n]+$/.test(t);
  const openTag = (el) => {
    let s = `<${el.name}`;
    for (const [k, v] of Object.entries(el.attrs)) if (v !== undefined && v !== null) s += ` ${k}="${escapeAttr(v, rawTab)}"`;
    return s;
  };
  const wopts = { rawTab, crlf, collapse };
  const missing = [false, false, false];
  const stack = [];
  const names = [];
  let rootDone = false;
  let last = 0;
  let skip = 0;

  const refill = () => {
    if (eof) return false;
    const top = stack.length ? stack[stack.length - 1] : null;
    const cut = Math.min(last, pin >= 0 ? pin : Infinity, top && top.kids === 0 ? top.opened0 : Infinity);
    if (cut > cutMin) {
      text = text.slice(cut);
      last -= cut;
      if (pin >= 0) pin -= cut;
      for (const n of stack) n.opened0 -= cut;
      re.lastIndex -= cut;
    }
    const p = pull();
    if (p === null) { eof = true; return false; }
    text += p;
    return true;
  };
  const nextTag = () => {
    for (;;) {
      const li = re.lastIndex;
      const m = re.exec(text);
      if (!m) { re.lastIndex = li; if (refill()) continue; return null; }
      let end = re.lastIndex;
      const kind = m[2] === undefined ? specialKind(m[0]) : -1;
      if (kind >= 0) {
        const stop = missing[kind] ? -1 : text.indexOf(SPECIAL[kind][1], end);
        if (stop < 0) {
          re.lastIndex = m.index;
          if (refill()) continue;
          missing[kind] = true; re.lastIndex = m.index + 1; continue;
        }
        end = stop + SPECIAL[kind][1].length;
        re.lastIndex = end;
      }
      return { m, end, kind };
    }
  };
  refill();

  const indent = (n) => '  '.repeat(n);
  const flush = (upto) => {
    for (let i = 0; i <= upto; i++) {
      const n = stack[i];
      if (n.opened) continue;
      n.opened = true;
      emit(`${indent(i)}${openTag(n.el)}>`);
    }
  };
  const written = (depth) => { if (depth >= 0) stack[depth].written++; };

  let tag;
  while ((tag = nextTag())) {
    const { m, end, kind } = tag;
    const depth = stack.length;
    const node = depth ? stack[depth - 1] : null;
    if (skip) {
      if (m[2] !== undefined) { if (m[1]) skip--; else if (!m[4]) skip++; }
      last = end;
      if (!skip) { }
      continue;
    }
    if (node && m.index > last && !blank(text, last, m.index)) {
      if (m[2] !== undefined && m[1] && node.kids === 0) { } else if (m[2] !== undefined && !m[1] && node.kids === 0) throw new StreamUnsupported('gemischter Inhalt');
      else if (node.kids > 0) throw new StreamUnsupported('gemischter Inhalt');
      else node.textSeen = true;
    }
    if (m[2] === undefined) {
      if (node && kind === 2) node.textSeen = true;
      last = end;
      continue;
    }
    if (m[1]) {
      last = end;
      if (!node) continue;
      stack.pop();
      names.pop();
      const d = stack.length;
      const { el } = node;
      if (node.kids === 0) {
        let t = '';
        if (m.index > node.opened0) t = contentText(text.slice(node.opened0, m.index));
        if (node.drop?.dropIfNoChildren || (node.drop?.dropIfNothingWritten && (!t || blankText(t)))) { handler.end?.(el, { kids: 0, written: 0 }, names); continue; }
        if (t && handler.leaf) t = handler.leaf(el, t, names);
        if (d > 0) flush(d - 1);
        emit(`${indent(d)}${openTag(el)}${t && !blankText(t) ? `>${txt(t)}</${el.name}>` : ' />'}`);
        written(d - 1);
      } else {
        if (node.textSeen) throw new StreamUnsupported('gemischter Inhalt');
        if (node.drop?.dropIfNothingWritten && node.written === 0) { handler.end?.(el, { kids: node.kids, written: 0 }, names); continue; }
        if (d > 0) flush(d - 1);
        if (node.opened) emit(`${indent(d)}</${el.name}>`); else emit(`${indent(d)}${openTag(el)} />`);
        written(d - 1);
      }
      handler.end?.(el, { kids: node.kids, written: node.written }, names);
      continue;
    }
    if (!node && rootDone) throw new StreamUnsupported('mehr als ein oberstes Element');
    if (node && node.textSeen) throw new StreamUnsupported('gemischter Inhalt');
    if (stack.length + 1 > XML_MAX_DEPTH) throw tooDeep();
    const attrs = {};
    if (m[3]) {
      ATTR_RE.lastIndex = 0;
      let a;
      while ((a = ATTR_RE.exec(m[3]))) attrs[a[1]] = decode(normalizeAttrSpace ? (a[2] ?? a[3]).replace(ATTR_SPACE, ' ') : (a[2] ?? a[3]));
    }
    if (node) node.kids++;
    const el = { name: m[2], attrs };
    last = end;
    const r = handler.start ? handler.start(el, names) : undefined;
    if (r === DROP) {
      if (!m[4]) skip = 1;
      continue;
    }
    if (r === WINDOW) {
      let stop = end;
      pin = m.index;
      if (!m[4]) {
        let level = 1;
        let t2;
        while (level && (t2 = nextTag())) {
          if (t2.m[2] === undefined) continue;
          if (t2.m[1]) level--; else if (!t2.m[4]) { level++; if (level + stack.length + 1 > XML_MAX_DEPTH) throw tooDeep(); }
          stop = t2.end;
        }
      }
      last = stop;
      const tree = child(parseXml(text.slice(pin, stop), { normalizeAttrSpace }), el.name);
      pin = -1;
      const out = handler.window(tree, names) ?? [];
      if (out.length) {
        if (depth > 0) flush(depth - 1);
        for (const e of out) for (const line of xmlLines(e, indent(depth), wopts)) emit(line);
        written(depth - 1);
      }
      continue;
    }
    if (!node) rootDone = true;
    if (!node && el.name !== 'KNX') throw new StreamUnsupported('Wurzel ist nicht KNX');
    if (m[4]) {
      if (r?.dropIfNoChildren) { handler.end?.(el, { kids: 0, written: 0 }, names); continue; }
      if (r?.dropIfNothingWritten) { handler.end?.(el, { kids: 0, written: 0 }, names); continue; }
      if (depth > 0) flush(depth - 1);
      emit(`${indent(depth)}${openTag(el)} />`);
      written(depth - 1);
      handler.end?.(el, { kids: 0, written: 0 }, names);
      continue;
    }
    stack.push({ el, opened: false, opened0: end, kids: 0, written: 0, textSeen: false, drop: r && typeof r === 'object' ? r : null });
    names.push(el.name);
  }
  if (stack.length) throw new StreamUnsupported('Elemente nicht geschlossen');
  if (!rootDone) throw new StreamUnsupported('kein Wurzelelement');
  if (dry) return null;
  if (bytes) {
    if (buf.length || !chunks.length) flushChunk();
    const lastChunk = chunks[chunks.length - 1];
    chunks[chunks.length - 1] = lastChunk.subarray(0, lastChunk.length - 2);
    return chunks;
  }
  if (buf.length) chunks.push(buf.join('\r\n'));
  return `${bom ? '﻿' : ''}<?xml version="1.0" encoding="utf-8"?>\r\n${chunks.join('\r\n')}`;
}
