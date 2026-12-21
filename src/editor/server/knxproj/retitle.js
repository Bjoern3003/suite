import { decodeText } from '../../../shared/core/knxproj-container.js';
import { escapeAttr, rewriteProjectId } from '../../../shared/core/knxproj-write.js';

function setAttr(tag, name, value) {
  if (value === undefined || value === null) return tag;
  const re = new RegExp(String.raw`(\s${name}=")[^"]*(")`);
  return re.test(tag) ? tag.replace(re, (_m, a, b) => `${a}${escapeAttr(value)}${b}`) : tag;
}

export function retitleXmlText(text, { from, to, name, guid, at } = {}) {
  let out = from && to ? rewriteProjectId(text, from, to) : text;
  out = out.replace(/<ProjectInformation\b[^>]*>/, (tag) => setAttr(setAttr(setAttr(tag, 'Name', name), 'Guid', guid), 'LastModified', at));
  return out;
}

export function retitleXmlBytes(bytes, opts) {
  const bom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
  const text = retitleXmlText(decodeText(bytes), opts);
  return Buffer.from(`${bom ? '﻿' : ''}${text}`, 'utf8');
}
