
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const BARE_URL = /https?:\/\/(?:(?!&quot;|&lt;|&gt;)[^\s<\u0000-\u0003])+/g;
function bareLink(url, bare) {
  let u = url.replace(/[.,;:!?'*_]+$/, '');
  while (u.endsWith(')') && !u.includes('(')) u = u.slice(0, -1).replace(/[.,;:!?'*_]+$/, '');
  if (!/^https?:\/\/[^/]/.test(u)) return url;
  bare.push(`<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  return `\u0002${bare.length - 1}\u0002${url.slice(u.length)}`;
}

function inline(s, gfm = false) {
  s = s.replace(/[\u0000-\u0003]/g, '');
  const codes = [];
  let t = s.replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<br\s*\/?>/gi, '\u0001')
    .replace(/<\/?[a-z][a-z0-9]*(\s[^>]*)?\/?>/gi, '');
  t = esc(t)
    .replace(/\u0001/g, '<br>')
  const links = [];
  t = mdLinks(t, links);
  const bare = [];
  if (gfm) {
    t = t.split(/(\u0003\d+\u0003(?:(?!<\/a>).)*<\/a>)/).map((part, i) => (i % 2 ? part
      : part.replace(BARE_URL, (m) => bareLink(m, bare)))).join('');
  }
  t = t
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (m, a, b) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  if (gfm) t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>').replace(/\u0002(\d+)\u0002/g, (m, n) => bare[n]);
  t = t.replace(/\u0003(\d+)\u0003/g, (m, n) => links[n] ?? '');
  return t.replace(/\u0000(\d+)\u0000/g, (m, n) => `<code>${esc(codes[n])}</code>`);
}

function mdLinks(t, links) {
  let out = '';
  let pos = 0;
  const re = /\[([^\]]+)\]\(/g;
  for (let m; (m = re.exec(t));) {
    const from = m.index + m[0].length;
    let depth = 0;
    let k = from;
    for (; k < t.length; k++) {
      const c = t[k];
      if (c === '(') depth++;
      else if (c === ')') { if (!depth) break; depth--; } else if (/\s/.test(c)) break;
    }
    const url = t.slice(from, k);
    const close = t[k] === ')' ? k : t.indexOf(')', k);
    if (close < 0) continue;
    out += t.slice(pos, m.index);
    if (/^https?:./.test(url)) {
      links.push(`<a href="${url}" target="_blank" rel="noopener">`);
      out += `\u0003${links.length - 1}\u0003${m[1]}</a>`;
    } else out += m[1];
    pos = re.lastIndex = close + 1;
  }
  return out + t.slice(pos);
}

function joinLines(lines, gfm = false) {
  let html = '';
  lines.forEach((l, i) => {
    const hard = l.endsWith('  ') || l.endsWith('\\');
    html += inline(l.replace(/\\$/, '').trim(), gfm);
    if (i < lines.length - 1) html += hard ? '<br>' : ' ';
  });
  return html;
}

const LIST = /^\s*([-*+]|\d+\.)\s+/;
const indentOf = (l) => { let n = 0; for (const c of l) { if (c === ' ') n++; else if (c === '\t') n += 4; else break; } return n; };
const skipBlank = (lines, i) => { while (i < lines.length && /^\s*$/.test(lines[i])) i++; return i; };
const isOrdered = (l) => /^\s*\d+\./.test(l);

function parseList(lines, i, gfm, top = false) {
  const base = indentOf(lines[i]);
  const ordered = isOrdered(lines[i]);
  const start = ordered ? parseInt(/^\s*(\d+)/.exec(lines[i])[1], 10) : 1;
  const items = [];
  while (i < lines.length && LIST.test(lines[i])) {
    const ind = indentOf(lines[i]);
    if ((ind < base && !top) || isOrdered(lines[i]) !== ordered) break;
    const item = [lines[i].replace(LIST, '')];
    i++;
    while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !LIST.test(lines[i])) item.push(lines[i++]);
    let html = joinLines(item, gfm);
    for (;;) {
      const j = skipBlank(lines, i);
      if (j < lines.length && LIST.test(lines[j]) && indentOf(lines[j]) > ind) {
        const r = parseList(lines, j, gfm);
        html += r.html; i = r.next;
      } else break;
    }
    items.push(`<li>${html}</li>`);
    const j = skipBlank(lines, i);
    if (j > i && j < lines.length && LIST.test(lines[j]) && (top || indentOf(lines[j]) >= base) && isOrdered(lines[j]) === ordered) i = j;
  }
  const tag = ordered ? 'ol' : 'ul';
  const attr = ordered && start !== 1 ? ` start="${start}"` : '';
  return { html: `<${tag}${attr}>${items.join('')}</${tag}>`, next: i };
}

const BLOCK_START = /^(#{1,6}\s|```|\s*\|.*\|\s*$|\s*([-*+]|\d+\.)\s|>|( {4}|\t)\S)/;

function headingText(s) {
  const ws = (c) => /\s/.test(c);
  let end = s.length;
  while (end > 0 && ws(s[end - 1])) end--;
  while (end > 0 && s[end - 1] === '#') end--;
  while (end > 0 && ws(s[end - 1])) end--;
  return s.slice(0, end);
}

export function markdown(src, { gfm = false } = {}) {
  const lines = src.replace(/^﻿/, '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      out.push(`<h${m[1].length}>${inline(headingText(m[2]), gfm)}</h${m[1].length}>`); i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^( {4}|\t)\S/.test(line)) {
      const buf = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || (/^\s*$/.test(lines[i]) && /^( {4}|\t)\S/.test(lines[i + 1] ?? '')))) buf.push(lines[i++].replace(/^( {4}|\t)/, ''));
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r));
      const [head, ...rest] = body;
      if (!head) continue;
      out.push('<table><thead><tr>' + cells(head).map((c) => `<th>${inline(c, gfm)}</th>`).join('') + '</tr></thead><tbody>'
        + rest.map((r) => '<tr>' + cells(r).map((c) => `<td>${inline(c, gfm)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (LIST.test(line)) {
      const r = parseList(lines, i, gfm, true);
      out.push(r.html); i = r.next; continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${markdown(buf.join('\n'), { gfm })}</blockquote>`); continue;
    }
    const buf = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !BLOCK_START.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) buf.push(lines[i++]);
    const html = joinLines(buf, gfm);
    if (html.trim()) out.push(`<p>${html}</p>`);
  }
  return out.join('\n');
}
