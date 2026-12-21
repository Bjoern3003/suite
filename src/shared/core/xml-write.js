import { child } from './xml.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#xA;', '\r': '&#xD;', '\t': '&#x9;' };
const INVALID_XML = /[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const validXml = (v) => String(v).replace(INVALID_XML, '');
const PLAIN_ATTR = /^[ !#-%'-;=?-~]*$/;
export const escapeAttr = (v) => (typeof v === 'string' && PLAIN_ATTR.test(v) ? v : validXml(v).replace(/[&<>"\n\r\t]/g, (c) => ESC[c]));

const TEXT_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#xD;' };
export const escapeText = (v) => validXml(v).replace(/[&<>\r]/g, (c) => TEXT_ESC[c]);

export const openTag = (el) => {
  let s = `<${el.name}`;
  for (const [k, v] of Object.entries(el.attrs)) if (v !== undefined && v !== null) s += ` ${k}="${escapeAttr(v)}"`;
  return s;
};
const inlineXml = (el) => {
  const s = openTag(el);
  if (!el.children.length) return el.text ? `${s}>${escapeText(el.text)}</${el.name}>` : `${s} />`;
  const texts = el.texts ?? [];
  let body = '';
  let t = 0;
  el.children.forEach((c, i) => {
    for (; t < texts.length && texts[t].at <= i; t++) body += escapeText(texts[t].text);
    body += inlineXml(c);
  });
  for (; t < texts.length; t++) body += escapeText(texts[t].text);
  return `${s}>${body}</${el.name}>`;
};
const pushXmlLines = (out, el, ind) => {
  if (el.children.length && el.texts?.length) { out.push(`${ind}${inlineXml(el)}`); return; }
  const s = `${ind}${openTag(el)}`;
  if (!el.children.length) { out.push(el.text ? `${s}>${escapeText(el.text)}</${el.name}>` : `${s} />`); return; }
  out.push(`${s}>`);
  for (const c of el.children) pushXmlLines(out, c, `${ind}  `);
  out.push(`${ind}</${el.name}>`);
};
const noRoot = (fn) => `${fn}: Dokumentelement erwartet (z. B. KNX-Element), nicht den Wurzelknoten #root von parseXml`;

export function writeXml(root, { bom = true } = {}) {
  if (root.name === '#root') throw new Error(noRoot('writeXml'));
  const out = [];
  pushXmlLines(out, root, '');
  return `${bom ? '﻿' : ''}<?xml version="1.0" encoding="utf-8"?>\r\n${out.join('\r\n')}`;
}

export const isMixed = (el) => el.children.length > 0 && !!el.texts?.length;

export function writeXmlFragment(el, depth = 0, { inline = false } = {}) {
  if (el.name === '#root') throw new Error(noRoot('writeXmlFragment'));
  if (inline) return inlineXml(el);
  const ind = '  '.repeat(depth);
  const out = [];
  pushXmlLines(out, el, ind);
  return out.join('\r\n').slice(ind.length);
}

export const SPLICE_SER = { fragment: (el, depth) => writeXmlFragment(el, depth), openTag: (el) => openTag(el), isMixed: (el) => isMixed(el) };
export const newSpliceStats = () => ({ spliced: 0, full: 0, parsed: 0, failed: 0, lastError: null });

export function spliceTarget(chain) {
  const i = chain.findIndex(isMixed);
  const k = i >= 0 ? i : chain.length - 1;
  return { el: chain[k], depth: k };
}

export function isNormal(text, tree) {
  const root = tree?.name === '#root' ? child(tree, 'KNX') ?? tree.children[0] : tree;
  if (!root) return false;
  try { return writeXml(root, { bom: text.charCodeAt(0) === 0xFEFF }) === text; } catch { return false; }
}

export function sameXml(a, b) {
  if (a.name !== b.name || a.children.length !== b.children.length || (a.text ?? '') !== (b.text ?? '')) return false;
  const ka = Object.keys(a.attrs);
  if (ka.length !== Object.keys(b.attrs).length || ka.some((k) => a.attrs[k] !== b.attrs[k])) return false;
  const ta = a.texts ?? [];
  const tb = b.texts ?? [];
  if (ta.length !== tb.length || ta.some((x, i) => x.at !== tb[i].at || x.text !== tb[i].text)) return false;
  return a.children.every((c, i) => sameXml(c, b.children[i]));
}

export const el = (name, attrs = {}, children = []) => ({ name, attrs: Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined && v !== null)), children });
