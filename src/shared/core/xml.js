
const TAG_RE = /<!--|<\?|<!\[CDATA\[|<!DOCTYPE[^>]*>|<(\/)?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>/g;
const SPECIAL = [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']]>']];
const specialKind = (open) => SPECIAL.findIndex((x) => x[0] === open);
const ATTR_RE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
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

const lines = (s) => (s.indexOf('\r') < 0 ? s : s.replace(/\r\n?/g, '\n'));
const textOf = (raw) => decode(lines(raw));
function contentText(raw) {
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
function blank(s, from, to) {
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i);
    if (c !== 32 && c !== 10 && c !== 13 && c !== 9) return false;
  }
  return true;
}

export const XML_MAX_DEPTH = 2000;
const N_ = (text) => text;

export function byteOffset(text, at) { return new TextEncoder().encode(text.slice(0, at)).length; }

export const flat = (x) => (x.length < 13 ? x : JSON.parse(JSON.stringify(x)));

export function createXmlParser({ spans = false, detach = false } = {}) {
  const pool = detach ? new Map() : null;
  const I = pool ? (x) => { let v = pool.get(x); if (v === undefined) { v = flat(x); pool.set(v, v); } return v; } : (x) => x;
  const root = { name: '#root', attrs: {}, children: [] };
  if (spans) root.span = { start: 0, end: 0, innerStart: 0, innerEnd: 0 };
  const stack = [root];
  const opened = [0];
  const parts = [null];
  const missing = [false, false, false];
  let buf = '';
  let base = 0;
  let scan = 0;
  let last = 0;
  let started = false;

  function run(final) {
    if (!started) {
      if (!buf.length) return null;
      started = true;
      const bom = buf.charCodeAt(0) === 0xfeff ? 1 : 0;
      scan = last = bom;
      if (spans) root.span.innerStart = bom;
    }
    TAG_RE.lastIndex = scan;
    let m;
    let wait = null;
    while ((m = TAG_RE.exec(buf))) {
      if (!final && buf.indexOf('<', scan) < m.index) break;
      let end = TAG_RE.lastIndex;
      const kind = m[2] === undefined ? specialKind(m[0]) : -1;
      if (kind >= 0) {
        const stop = missing[kind] ? -1 : buf.indexOf(SPECIAL[kind][1], end);
        if (stop < 0 && !final) { wait = SPECIAL[kind][1]; break; }
        if (stop < 0) { missing[kind] = true; TAG_RE.lastIndex = m.index + 1; continue; }
        end = stop + SPECIAL[kind][1].length;
        TAG_RE.lastIndex = end;
      }
      const depth = stack.length - 1;
      if (depth > 0 && m.index > last) {
        if (!blank(buf, last, m.index)) (parts[depth] ??= []).push({ at: stack[depth].children.length, text: I(textOf(buf.slice(last, m.index))) });
      }
      last = end;
      scan = end;
      if (m[2] === undefined) {
        if (depth > 0 && kind === 2) {
          (parts[depth] ??= []).push({ at: stack[depth].children.length, text: I(lines(buf.slice(m.index + 9, end - 3))) });
        }
        continue;
      }
      if (m[1]) {
        if (depth > 0) {
          const el = stack[depth];
          if (!el.children.length) {
            if (m.index > opened[depth]) {
              const t = contentText(buf.slice(opened[depth], m.index));
              if (t) el.text = I(t);
            }
          } else if (parts[depth]) {
            el.texts = parts[depth];
            el.text = I(parts[depth].map((p) => p.text).join(''));
          }
          if (spans) { el.span.innerEnd = base + m.index; el.span.end = base + end; }
          if (el.children.length) el.children = el.children.slice();
          stack.pop(); opened.pop(); parts.pop();
        }
        continue;
      }
      const attrs = {};
      if (m[3]) {
        ATTR_RE.lastIndex = 0;
        let a;
        while ((a = ATTR_RE.exec(m[3]))) attrs[a[1]] = I(decode(a[2] ?? a[3]));
      }
      const el = { name: I(m[2]), attrs, children: [] };
      if (spans) el.span = m[4] ? { start: base + m.index, end: base + end, innerStart: -1, innerEnd: -1 } : { start: base + m.index, end: -1, innerStart: base + end, innerEnd: -1 };
      stack[depth].children.push(el);
      if (!m[4]) {
        if (stack.length > XML_MAX_DEPTH) {
          const err = new Error('Die Datei ist beschädigt: XML zu tief verschachtelt.');
          err.text = N_('Die Datei ist beschädigt: XML zu tief verschachtelt.');
          err.params = null;
          err.code = 'CORRUPT';
          throw err;
        }
        stack.push(el); opened.push(last); parts.push(null);
      }
    }
    if (final) return null;
    if (!m) { const lt = buf.indexOf('<', scan); scan = lt < 0 ? buf.length : lt; }
    const top = stack.length - 1;
    const keep = Math.min(scan, top > 0 ? (stack[top].children.length === 0 ? opened[top] : last) : scan);
    if (keep > 0) {
      buf = buf.slice(keep); base += keep; scan -= keep; last = Math.max(0, last - keep);
      for (let i = 0; i < opened.length; i++) opened[i] -= keep;
    }
    return wait;
  }

  let pend = [];
  let skip = null;
  const flush = () => { if (pend.length) { buf += pend.join(''); pend = []; } skip = null; };

  return {
    write(chunk) {
      if (skip) {
        if (skip.term === undefined) {
          if (chunk.indexOf('<') < 0) { pend.push(chunk); return; }
        } else {
          const w = skip.tail + chunk;
          if (w.indexOf(skip.term) < 0) { pend.push(chunk); skip.tail = w.slice(-(skip.term.length - 1)); return; }
        }
        flush();
      }
      buf += chunk;
      const wait = run(false);
      if (wait) skip = { term: wait, tail: buf.slice(-(wait.length - 1)) };
      else if (started && scan >= buf.length) skip = { term: undefined };
    },
    end(chunk = '') {
      flush();
      buf += chunk;
      run(true);
      if (stack.length > 1 || (last < buf.length && buf.indexOf('<', last) >= 0)) {
        const err = new Error('Die Datei ist beschädigt: XML unvollständig (abgeschnitten).');
        err.text = N_('Die Datei ist beschädigt: XML unvollständig (abgeschnitten).');
        err.truncated = true;
        err.params = null;
        err.code = 'CORRUPT';
        throw err;
      }
      if (spans) { root.span.end = root.span.innerEnd = base + buf.length; }
      if (root.children.length) root.children = root.children.slice();
      return root;
    },
  };
}

export function parseXml(text, opts = {}) {
  return createXmlParser(opts).end(text);
}

const child = (el, name) => el && el.children.find((c) => c.name === name);
const kids = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);

export { child, kids };

export function mergeXmlTree(a, b) {
  const keyOf = (c) => `${c.name}|${c.attrs.Id ?? c.attrs.RefId ?? c.attrs.Identifier ?? c.attrs.AttributeName ?? JSON.stringify(c.attrs)}`;
  const have = new Map(a.children.map((c) => [keyOf(c), c]));
  for (const c of b.children) {
    const hit = have.get(keyOf(c));
    if (hit) mergeXmlTree(hit, c);
    else { a.children.push(c); have.set(keyOf(c), c); }
  }
}
