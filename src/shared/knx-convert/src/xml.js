
export const TAG_RE = /<!--|<\?|<!\[CDATA\[|<!DOCTYPE[^>]*>|<(\/)?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>/g;
export const SPECIAL = [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']]>']];
export const specialKind = (open) => SPECIAL.findIndex((x) => x[0] === open);
export const ATTR_RE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decode(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

export const lines = (s) => (s.indexOf('\r') < 0 ? s : s.replace(/\r\n?/g, '\n'));
export const textOf = (raw) => decode(lines(raw));
export function contentText(raw) {
  if (raw.indexOf('<') < 0) return textOf(raw);
  let out = '';
  let last = 0;
  let pos = 0;
  const missing = [false, false, false];
  while ((pos = raw.indexOf('<', pos)) >= 0) {
    const kind = SPECIAL.findIndex((x) => raw.startsWith(x[0], pos));
    const stop = kind < 0 || missing[kind] ? -1 : raw.indexOf(SPECIAL[kind][1], pos + SPECIAL[kind][0].length);
    if (stop < 0) { if (kind >= 0) missing[kind] = true; pos++; continue; }
    out += textOf(raw.slice(last, pos));
    if (kind === 2) out += lines(raw.slice(pos + 9, stop));
    pos = last = stop + SPECIAL[kind][1].length;
  }
  return out + textOf(raw.slice(last));
}
export function blank(s, from, to) {
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i);
    if (c !== 32 && c !== 10 && c !== 13 && c !== 9) return false;
  }
  return true;
}

export const XML_MAX_DEPTH = 2000;
const N_ = (text) => text;

export function tooDeep() {
  const err = new Error('Die Datei ist beschädigt: XML zu tief verschachtelt.');
  err.text = N_('Die Datei ist beschädigt: XML zu tief verschachtelt.');
  err.params = null;
  err.code = 'CORRUPT';
  return err;
}

export const ATTR_SPACE = /\r\n|[\r\n\t]/g;
export function parseXml(text, options = {}) {
  const normalizeAttrSpace = options.normalizeAttrSpace === true;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const opened = [0];
  const parts = [null];
  TAG_RE.lastIndex = 0;
  let last = 0;
  let m;
  const missing = [false, false, false];
  while ((m = TAG_RE.exec(text))) {
    let end = TAG_RE.lastIndex;
    const kind = m[2] === undefined ? specialKind(m[0]) : -1;
    if (kind >= 0) {
      const stop = missing[kind] ? -1 : text.indexOf(SPECIAL[kind][1], end);
      if (stop < 0) { missing[kind] = true; TAG_RE.lastIndex = m.index + 1; continue; }
      end = stop + SPECIAL[kind][1].length;
      TAG_RE.lastIndex = end;
    }
    const depth = stack.length - 1;
    if (depth > 0 && m.index > last) {
      if (!blank(text, last, m.index)) (parts[depth] ??= []).push({ at: stack[depth].children.length, text: textOf(text.slice(last, m.index)) });
    }
    last = end;
    if (m[2] === undefined) {
      if (depth > 0 && kind === 2) {
        (parts[depth] ??= []).push({ at: stack[depth].children.length, text: lines(text.slice(m.index + 9, end - 3)) });
      }
      continue;
    }
    if (m[1]) {
      if (depth > 0) {
        const el = stack[depth];
        if (!el.children.length) {
          if (m.index > opened[depth]) {
            const t = contentText(text.slice(opened[depth], m.index));
            if (t) el.text = t;
          }
        } else if (parts[depth]) {
          el.texts = parts[depth];
          el.text = parts[depth].map((p) => p.text).join('');
        }
        stack.pop(); opened.pop(); parts.pop();
      }
      continue;
    }
    const attrs = {};
    if (m[3]) {
      ATTR_RE.lastIndex = 0;
      let a;
      while ((a = ATTR_RE.exec(m[3]))) attrs[a[1]] = decode(normalizeAttrSpace ? (a[2] ?? a[3]).replace(ATTR_SPACE, ' ') : (a[2] ?? a[3]));
    }
    const el = { name: m[2], attrs, children: [] };
    stack[depth].children.push(el);
    if (!m[4]) {
      if (stack.length > XML_MAX_DEPTH) throw tooDeep();
      stack.push(el); opened.push(last); parts.push(null);
    }
  }
  Object.defineProperty(root, 'open', { value: stack.length - 1 });
  return root;
}

export function scanXml(text, rootName = 'KNX') {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let depth = 0;
  let hasRoot = false;
  TAG_RE.lastIndex = 0;
  let m;
  const missing = [false, false, false];
  while ((m = TAG_RE.exec(text))) {
    const kind = m[2] === undefined ? specialKind(m[0]) : -1;
    if (kind >= 0) {
      const stop = missing[kind] ? -1 : text.indexOf(SPECIAL[kind][1], TAG_RE.lastIndex);
      if (stop < 0) { missing[kind] = true; TAG_RE.lastIndex = m.index + 1; continue; }
      TAG_RE.lastIndex = stop + SPECIAL[kind][1].length;
    }
    if (m[2] === undefined) continue;
    if (m[1]) { if (depth > 0) depth--; continue; }
    if (depth === 0 && m[2] === rootName) hasRoot = true;
    if (!m[4]) {
      if (depth + 1 > XML_MAX_DEPTH) throw tooDeep();
      depth++;
    }
  }
  return { hasRoot, open: depth };
}

export const child = (el, name) => el && el.children.find((c) => c.name === name);
export const kids = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#xA;', '\r': '&#xD;', '\t': '&#x9;' };
const INVALID_XML = /[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const validXml = (v) => String(v).replace(INVALID_XML, '');
const PLAIN_ATTR = /^[ !#-%'-;=?-~]*$/;
export const escapeAttr = (v, rawTab = false) => (typeof v === 'string' && PLAIN_ATTR.test(v) ? v : validXml(v).replace(rawTab ? /[&<>"\n\r]/g : /[&<>"\n\r\t]/g, (c) => ESC[c]));

const TEXT_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#xD;' };
export const escapeText = (v) => validXml(v).replace(/[&<>\r]/g, (c) => TEXT_ESC[c]);

export function writeXml(root, { bom = true, rawTab = false, crlf = false, collapse = false } = {}) {
  if (root.name === '#root') throw new Error('writeXml: Dokumentelement erwartet (z. B. KNX-Element), nicht den Wurzelknoten #root von parseXml');
  const out = xmlLines(root, '', { rawTab, crlf, collapse });
  return `${bom ? '﻿' : ''}<?xml version="1.0" encoding="utf-8"?>\r\n${out.join('\r\n')}`;
}

export function xmlLines(root, ind0, { rawTab = false, crlf = false, collapse = false } = {}) {
  const out = [];
  const txt = (v) => { const e = escapeText(v); return crlf && e.indexOf('\n') >= 0 ? e.replace(/\n/g, '\r\n') : e; };
  const blankText = (t) => collapse && /^[ \t\n]+$/.test(t);
  const open = (el) => {
    let s = `<${el.name}`;
    for (const [k, v] of Object.entries(el.attrs)) if (v !== undefined && v !== null) s += ` ${k}="${escapeAttr(v, rawTab)}"`;
    return s;
  };
  const inline = (el) => {
    const s = open(el);
    if (!el.children.length) return el.text && !blankText(el.text) ? `${s}>${txt(el.text)}</${el.name}>` : `${s} />`;
    const texts = el.texts ?? [];
    let body = '';
    let t = 0;
    el.children.forEach((c, i) => {
      for (; t < texts.length && texts[t].at <= i; t++) body += txt(texts[t].text);
      body += inline(c);
    });
    for (; t < texts.length; t++) body += txt(texts[t].text);
    return `${s}>${body}</${el.name}>`;
  };
  const rec = (el, ind) => {
    if (el.children.length && el.texts?.length) { out.push(`${ind}${inline(el)}`); return; }
    const s = `${ind}${open(el)}`;
    if (!el.children.length) { out.push(el.text && !blankText(el.text) ? `${s}>${txt(el.text)}</${el.name}>` : `${s} />`); return; }
    out.push(`${s}>`);
    for (const c of el.children) rec(c, `${ind}  `);
    out.push(`${ind}</${el.name}>`);
  };
  rec(root, ind0);
  return out;
}
