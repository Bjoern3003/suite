import { el } from './dom.js';
import { mod, ariaShortcut } from './keys.js';
import { t } from './i18n.js';
import { uiSelect } from './ui-select.js';
import { N_ } from '../core/i18n.js';
import { commentDoc, docToRtf, docText, sameDoc, textToDoc } from '../core/rtf.js';
import { formatRange, rangeFormat, rangeList, toggleList, replaceRange, wordAt, docLength, limitFormats } from '../core/doc-edit.js';

export const RICH_TOOLS = ['size', 'b', 'i', 'u', 'color', 'list'];

export const RICH_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];
const RICH_COLORS = [
  { value: null, label: N_('Automatisch') },
  { value: '#c00000', label: N_('Rot') },
  { value: '#ed7d31', label: N_('Orange') },
  { value: '#00b050', label: N_('Grün') },
  { value: '#0070c0', label: N_('Blau') },
  { value: '#7f7f7f', label: N_('Grau') },
];
const FORMAT_KEYS = { b: 'b', i: 'i', u: 'u' };
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'SELECT', 'INPUT', 'TEXTAREA', 'BUTTON']);
const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ADDRESS', 'DL', 'DT', 'DD', 'FIGURE', 'FIGCAPTION', 'HR', 'MAIN', 'NAV', 'ASIDE', 'BODY', 'HTML']);
const FONT_SIZES = [0, 8, 10, 12, 14, 18, 24, 36];
const ALIGNS = new Set(['center', 'right', 'justify']);

export function docToDom(doc, host) {
  host.replaceChildren();
  host.style.fontSize = `${(doc.size ?? 16) / 2}pt`;
  const paras = doc.paras?.length ? doc.paras : [{ runs: [] }];
  let list = null;
  for (const p of paras) {
    const bullet = p.list === 'bullet';
    if (bullet && !list) { list = el('ul', 'rich-list'); host.append(list); }
    if (!bullet) list = null;
    const node = el(bullet ? 'li' : 'div', 'rich-para');
    if (ALIGNS.has(p.align)) node.style.textAlign = p.align;
    const runs = (p.runs ?? []).filter((r) => r.text);
    for (const r of runs) {
      const s = el('span', '');
      s.textContent = r.text;
      if (r.b) s.style.fontWeight = 'bold';
      if (r.i) s.style.fontStyle = 'italic';
      if (r.u) s.style.textDecoration = 'underline';
      if (r.size) s.style.fontSize = `${r.size / 2}pt`;
      if (r.color) s.style.color = r.color;
      node.append(s);
    }
    if (!runs.length) node.append(document.createElement('br'));
    (list ?? host).append(node);
  }
}

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0');
function cssColor(v) {
  const s = String(v ?? '').trim().toLowerCase();
  let m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return `#${m[1]}`;
  m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
    return `#${hex2(m[1])}${hex2(m[2])}${hex2(m[3])}`;
  }
  return null;
}
function cssSize(v, cur) {
  const m = /^([\d.]+)(pt|px|em|rem|%)$/.exec(String(v ?? '').trim().toLowerCase());
  if (!m) return null;
  const n = parseFloat(m[1]);
  const half = m[2] === 'pt' ? n * 2 : m[2] === 'px' ? n * 1.5 : m[2] === '%' ? cur * n / 100 : m[2] === 'rem' ? n * 24 : cur * n;
  const r = Math.round(half);
  return r >= 2 && r <= 400 ? r : null;
}

function formatOf(node, f) {
  const g = { ...f };
  const tag = node.tagName;
  if (tag === 'B' || tag === 'STRONG') g.b = true;
  if (tag === 'I' || tag === 'EM') g.i = true;
  if (tag === 'U' || tag === 'INS') g.u = true;
  if (tag === 'FONT') {
    const c = cssColor(node.getAttribute('color'));
    if (c) g.color = c;
    const n = parseInt(node.getAttribute('size'), 10);
    if (n >= 1 && n <= 7) g.size = FONT_SIZES[n] * 2;
  }
  const st = node.style;
  if (st) {
    const w = st.fontWeight;
    if (w === 'bold' || w === 'bolder' || Number(w) >= 600) g.b = true;
    else if (w === 'normal' || w === 'lighter' || (Number(w) > 0 && Number(w) < 600)) g.b = false;
    if (st.fontStyle === 'italic' || st.fontStyle === 'oblique') g.i = true;
    else if (st.fontStyle === 'normal') g.i = false;
    if (/underline/.test(`${st.textDecoration ?? ''} ${st.textDecorationLine ?? ''}`)) g.u = true;
    const size = cssSize(st.fontSize, f.size);
    if (size) g.size = size;
    const c = cssColor(st.color);
    if (c) g.color = c;
  }
  return g;
}

function readDom(root, size, points = []) {
  const paras = [];
  let cur = null;
  let len = 0;
  const positions = points.map(() => null);
  const pos = () => (cur ? len : len + (paras.length ? 1 : 0));
  const startPara = (props) => {
    if (paras.length) len += 1;
    cur = { runs: [], ...props };
    paras.push(cur);
    return cur;
  };
  const ensure = (props) => cur ?? startPara(props);
  const mark = (node, offset, value) => points.forEach((p, k) => { if (positions[k] === null && p.node === node && p.offset === offset) positions[k] = value; });
  const addText = (s, f, props) => {
    if (!s) return;
    const p = ensure(props);
    const fmt = {};
    if (f.b) fmt.b = true;
    if (f.i) fmt.i = true;
    if (f.u) fmt.u = true;
    if (f.size && f.size !== size) fmt.size = f.size;
    if (f.color && f.color !== '#000000') fmt.color = f.color;
    p.runs.push({ text: s, ...fmt });
    len += s.length;
  };
  const trailingBr = (br, block) => {
    for (let n = br; n && n !== block; n = n.parentNode) {
      for (let s = n.nextSibling; s; s = s.nextSibling) {
        if (s.nodeType === 3 ? s.data.replace(/​/g, '') !== '' : s.nodeType === 1 && !SKIP_TAGS.has(s.tagName.toUpperCase())) return false;
      }
    }
    return true;
  };
  const walk = (node, f, props, block) => {
    const kids = node.childNodes;
    for (let i = 0; i <= kids.length; i++) {
      const isBlock = i < kids.length && kids[i].nodeType === 1 && BLOCK_TAGS.has(kids[i].tagName.toUpperCase());
      if (isBlock) cur = null;
      mark(node, i, pos());
      if (i === kids.length) break;
      const k = kids[i];
      if (k.nodeType === 3) {
        const parts = k.data.replace(/\r\n?/g, '\n').split('\n');
        const starts = [];
        parts.forEach((part, j) => {
          if (j > 0) { ensure(props); cur = null; ensure(props); }
          starts.push(pos());
          addText(part.replace(/\u200b/g, ''), f, props);
        });
        points.forEach((pt, n) => {
          if (positions[n] !== null || pt.node !== k) return;
          let off = pt.offset;
          for (let j = 0; j < parts.length; j++) {
            if (off <= parts[j].length) { positions[n] = starts[j] + parts[j].slice(0, off).replace(/\u200b/g, '').length; return; }
            off -= parts[j].length + 1;
          }
          positions[n] = starts[starts.length - 1] + parts[parts.length - 1].replace(/\u200b/g, '').length;
        });
        continue;
      }
      if (k.nodeType !== 1) continue;
      const tag = k.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (tag === 'BR') {
        if (!trailingBr(k, block)) { ensure(props); cur = null; }
        continue;
      }
      const g = formatOf(k, f);
      if (BLOCK_TAGS.has(tag)) {
        const align = (k.style?.textAlign || k.getAttribute('align') || '').toLowerCase();
        const sub = { ...props };
        if (tag === 'LI') sub.list = 'bullet';
        if (ALIGNS.has(align)) sub.align = align;
        const before = paras.length;
        cur = null;
        walk(k, g, sub, k);
        if (paras.length === before && tag !== 'UL' && tag !== 'OL' && tag !== 'TABLE' && tag !== 'TBODY' && tag !== 'HR') startPara(sub);
        cur = null;
      } else {
        walk(k, g, props, block);
        if (tag === 'TD' || tag === 'TH') addText('\t', f, props);
      }
    }
  };
  walk(root, { size }, {}, root);
  const doc = { size, paras: paras.map((p) => {
    const q = { runs: p.runs };
    if (p.list) q.list = p.list;
    if (p.align) q.align = p.align;
    return q;
  }) };
  const max = docLength(doc);
  return { doc, positions: positions.map((p) => (typeof p === 'number' ? Math.min(p, max) : null)) };
}

export const domToDoc = (root, size = 16) => readDom(root, size).doc;

export function htmlToDoc(html, size = 16) {
  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  return domToDoc(parsed.body, size);
}

export function createRichText(host, props = {}) {
  const ac = new AbortController();
  const on = (node, type, fn) => node.addEventListener(type, fn, { signal: ac.signal });
  let p = { ...props };
  const tools = new Set((Array.isArray(p.tools) ? p.tools : RICH_TOOLS).filter((k) => RICH_TOOLS.includes(k)));
  const allowed = new Set([...tools, ...(RICH_TOOLS.every((k) => tools.has(k)) ? ['align'] : [])]);
  let initial = commentDoc(p.value, { size: p.size ?? 16 });
  let size = initial.size;
  let last = null;
  let pending = null;
  const undo = [];
  const redo = [];
  let typing = 0;
  let destroyed = false;

  const root = el('div', `rich-text${p.readonly ? ' is-readonly' : ''}`);
  const editor = el('div', 'rich-editor', {
    id: p.id, role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': p.labelledBy, spellcheck: 'false',
    ...(p.readonly ? { 'aria-readonly': 'true' } : { contenteditable: 'true' }),
  });

  const btn = (cmd, icon, title, keys) => el('button', 'rich-btn', { type: 'button', 'data-cmd': cmd, title, 'aria-label': title, 'aria-pressed': 'false', 'aria-keyshortcuts': keys },
    el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }));
  const bold = btn('b', 'format-bold', t('Fett'), ariaShortcut('mod+b'));
  const italic = btn('i', 'format-italic', t('Kursiv'), ariaShortcut('mod+i'));
  const underline = btn('u', 'format-underline', t('Unterstrichen'), ariaShortcut('mod+u'));
  const sizeSel = uiSelect('rich-size', { title: t('Schriftgröße'), 'aria-label': t('Schriftgröße') },
    RICH_SIZES.map((n) => ({ value: String(n), label: String(n) })), { search: false });
  const colorBar = el('span', 'rich-color-bar', { 'aria-hidden': 'true' });
  const colorBtn = el('button', 'rich-btn rich-color', { type: 'button', 'data-cmd': 'color', title: t('Textfarbe'), 'aria-label': t('Textfarbe'), 'aria-haspopup': 'true', 'aria-expanded': 'false' },
    el('span', 'mdi mdi-format-color-text', { 'aria-hidden': 'true' }), colorBar);
  const palette = el('div', 'rich-palette', { role: 'menu', hidden: true }, ...RICH_COLORS.map((c) => {
    const b = el('button', 'rich-swatch', { type: 'button', role: 'menuitem', 'data-color': c.value ?? '', title: t(c.label), 'aria-label': t(c.label) });
    if (c.value) b.style.background = c.value;
    else b.classList.add('is-auto');
    return b;
  }));
  const listBtn = btn('list', 'format-list-bulleted', t('Aufzählung'));
  const groups = [
    tools.has('size') ? [el('span', 'mdi mdi-format-size rich-size-icon', { 'aria-hidden': 'true' }),
      el('span', 'rich-size-box', {}, sizeSel, el('span', 'rich-size-chevron mdi mdi-chevron-down', { 'aria-hidden': 'true' }))] : [],
    [[bold, 'b'], [italic, 'i'], [underline, 'u']].filter(([, k]) => tools.has(k)).map(([b]) => b),
    tools.has('color') ? [el('span', 'rich-color-box', {}, colorBtn, palette)] : [],
    tools.has('list') ? [listBtn] : [],
  ].filter((g) => g.length);
  const bar = el('div', 'rich-toolbar', { role: 'toolbar', 'aria-label': t('Formatierung') },
    ...groups.flatMap((g, k) => (k ? [el('span', 'rich-sep'), ...g] : g)));
  if (!p.readonly) root.append(bar);
  root.append(editor);
  host.append(root);
  docToDom(initial, editor);

  const read = (points = []) => readDom(editor, size, points);
  function selection() {
    const s = editor.ownerDocument.getSelection?.();
    if (!s || !s.rangeCount || !editor.contains(s.anchorNode) || !editor.contains(s.focusNode)) return null;
    const { positions } = read([{ node: s.anchorNode, offset: s.anchorOffset }, { node: s.focusNode, offset: s.focusOffset }]);
    if (positions.some((x) => x === null)) return null;
    return { start: Math.min(...positions), end: Math.max(...positions) };
  }
  function domPoint(pos) {
    const paras = [...editor.querySelectorAll('.rich-para')];
    let rest = pos;
    for (const para of paras) {
      const texts = [...para.querySelectorAll('span')].map((s) => s.firstChild).filter((n) => n?.nodeType === 3);
      const n = texts.reduce((m, x) => m + x.data.length, 0);
      if (rest <= n) {
        if (!texts.length) return { node: para, offset: 0 };
        for (const x of texts) {
          if (rest <= x.data.length) return { node: x, offset: rest };
          rest -= x.data.length;
        }
      }
      rest -= n + 1;
    }
    const lastPara = paras[paras.length - 1];
    return lastPara ? { node: lastPara, offset: lastPara.childNodes.length } : { node: editor, offset: 0 };
  }
  function select(start, end = start) {
    const s = editor.ownerDocument.getSelection?.();
    if (!s) return;
    const a = domPoint(start);
    const b = domPoint(end);
    try { s.setBaseAndExtent(a.node, a.offset, b.node, b.offset); } catch { }
    last = { start, end };
  }
  const current = () => selection() ?? last ?? { start: docLength(read().doc), end: docLength(read().doc) };

  function sync() {
    if (destroyed || p.readonly) return;
    const sel = selection();
    if (sel) last = sel;
    if (pending && (!sel || sel.start !== pending.pos || sel.end !== pending.pos)) pending = null;
    const r = last ?? { start: 0, end: 0 };
    const doc = read().doc;
    const fmt = { ...rangeFormat(doc, r.start, r.end), ...(pending?.patch ?? {}) };
    for (const [b, k] of [[bold, 'b'], [italic, 'i'], [underline, 'u']]) b.setAttribute('aria-pressed', fmt[k] === true ? 'true' : 'false');
    sizeSel.value = fmt.size === undefined ? '' : String((fmt.size ?? size) / 2);
    if (fmt.color) colorBar.style.background = fmt.color; else colorBar.style.removeProperty('background');
    listBtn.setAttribute('aria-pressed', rangeList(doc, r.start, r.end) ? 'true' : 'false');
  }

  function snapshot() {
    undo.push({ doc: read().doc, sel: current() });
    if (undo.length > 100) undo.shift();
    redo.length = 0;
  }
  function restore(from, to) {
    const s = from.pop();
    if (!s) return;
    to.push({ doc: read().doc, sel: current() });
    docToDom(s.doc, editor);
    select(s.sel.start, s.sel.end);
    pending = null;
    sync();
  }

  function run(fn) {
    if (p.readonly || destroyed) return;
    const sel = current();
    snapshot();
    typing = 0;
    const r = fn(read().doc, sel.start, sel.end);
    docToDom(r.doc, editor);
    editor.focus({ preventScroll: true });
    select(r.start, r.end);
    sync();
  }
  function format(patchOf) {
    const sel = current();
    const doc = read().doc;
    let [a, b] = [sel.start, sel.end];
    if (a === b) [a, b] = wordAt(doc, a);
    if (a === b) {
      const cur = { ...rangeFormat(doc, a, a), ...(pending?.pos === a ? pending.patch : {}) };
      pending = { pos: a, patch: { ...(pending?.pos === a ? pending.patch : {}), ...patchOf(cur) } };
      editor.focus({ preventScroll: true });
      select(a);
      syncPending();
      return;
    }
    run((d) => ({ doc: formatRange(d, a, b, patchOf(rangeFormat(d, a, b))), start: sel.start, end: sel.end }));
  }
  function syncPending() {
    const keep = pending;
    sync();
    pending = keep;
    if (!pending) return;
    const fmt = { ...rangeFormat(read().doc, pending.pos, pending.pos), ...pending.patch };
    for (const [b, k] of [[bold, 'b'], [italic, 'i'], [underline, 'u']]) b.setAttribute('aria-pressed', fmt[k] === true ? 'true' : 'false');
    sizeSel.value = String((fmt.size ?? size) / 2);
    if (fmt.color) colorBar.style.background = fmt.color; else colorBar.style.removeProperty('background');
  }
  const toggle = (k) => { if (tools.has(k)) format((f) => ({ [k]: f[k] !== true })); };
  const setSize = (pt) => { if (tools.has('size')) format(() => ({ size: Math.round(pt * 2) })); };
  const setColor = (c) => { if (tools.has('color')) format(() => ({ color: c || null })); };
  const list = () => { if (tools.has('list')) run((d, s, e) => ({ doc: toggleList(d, s, e), start: s, end: e })); };
  function insert(frag) {
    run((d, s, e) => {
      const r = replaceRange(d, s, e, frag);
      return { doc: r.doc, start: r.pos, end: r.pos };
    });
  }

  function commit() {
    if (p.readonly || destroyed) return;
    const doc = read().doc;
    if (sameDoc(doc, initial)) return;
    initial = doc;
    p.onCommit?.(docText(doc) === '' ? '' : docToRtf(doc, { size }));
  }

  if (!p.readonly) {
    for (const b of [bold, italic, underline, colorBtn, listBtn, ...palette.children]) on(b, 'mousedown', (e) => e.preventDefault());
    on(bold, 'click', () => toggle('b'));
    on(italic, 'click', () => toggle('i'));
    on(underline, 'click', () => toggle('u'));
    on(listBtn, 'click', list);
    on(sizeSel, 'change', () => { if (sizeSel.value) setSize(Number(sizeSel.value)); });
    const openPalette = (open) => {
      palette.hidden = !open;
      colorBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) palette.querySelector('.rich-swatch')?.focus({ preventScroll: true });
    };
    on(colorBtn, 'click', () => openPalette(palette.hidden));
    on(palette, 'click', (e) => {
      const s = e.target.closest?.('.rich-swatch');
      if (!s) return;
      openPalette(false);
      setColor(s.dataset.color);
    });
    on(palette, 'keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); openPalette(false); editor.focus({ preventScroll: true }); if (last) select(last.start, last.end); }
    });

    on(editor, 'keydown', (e) => {
      if (!mod(e)) return;
      const k = e.key.toLowerCase();
      if (!e.shiftKey && FORMAT_KEYS[k]) { e.preventDefault(); toggle(FORMAT_KEYS[k]); return; }
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) restore(redo, undo); else restore(undo, redo);
      }
    });
    on(editor, 'beforeinput', (e) => {
      const type = e.inputType ?? '';
      if (type === 'formatBold' || type === 'formatItalic' || type === 'formatUnderline') { e.preventDefault(); toggle(type === 'formatBold' ? 'b' : type === 'formatItalic' ? 'i' : 'u'); return; }
      if (type === 'insertUnorderedList') { e.preventDefault(); list(); return; }
      if (type === 'historyUndo') { e.preventDefault(); restore(undo, redo); return; }
      if (type === 'historyRedo') { e.preventDefault(); restore(redo, undo); return; }
      if (type.startsWith('format') || type === 'insertOrderedList' || type === 'insertHorizontalRule' || type === 'insertLink' || type === 'insertFromDrop') { e.preventDefault(); return; }
      if (type === 'insertText' && pending && e.data) {
        const sel = selection();
        if (sel && sel.start === pending.pos && sel.end === pending.pos) {
          e.preventDefault();
          const doc = read().doc;
          const f = { ...rangeFormat(doc, pending.pos, pending.pos), ...pending.patch };
          const run1 = { text: e.data };
          for (const k of ['b', 'i', 'u']) if (f[k] === true) run1[k] = true;
          if (f.size && f.size !== size) run1.size = f.size;
          if (f.color) run1.color = f.color;
          pending = null;
          insert({ size, paras: [{ runs: [run1] }] });
          return;
        }
      }
      if (type.startsWith('insert') || type.startsWith('delete')) {
        const now = Date.now();
        if (now - typing > 1000) snapshot();
        typing = now;
      }
    });
    on(editor, 'paste', (e) => {
      e.preventDefault();
      const data = e.clipboardData;
      const html = data?.getData('text/html');
      const text = data?.getData('text/plain') ?? '';
      const frag = limitFormats(html ? htmlToDoc(html, size) : textToDoc(text, { size }), allowed);
      if (!docLength(frag) && !frag.paras.length) return;
      insert(frag);
    });
    on(editor, 'dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; });
    on(editor, 'drop', (e) => e.preventDefault());
    for (const type of ['keyup', 'mouseup', 'input', 'focus']) on(editor, type, sync);
    on(root, 'focusout', (e) => {
      if (e.relatedTarget && root.contains(e.relatedTarget)) return;
      palette.hidden = true;
      colorBtn.setAttribute('aria-expanded', 'false');
      commit();
    });
    sync();
  }

  return {
    root,
    editor,
    doc: () => read().doc,
    focus: () => editor.focus({ preventScroll: true }),
    update(next = {}) {
      p = { ...p, ...next };
      if ('value' in next && !root.contains(editor.ownerDocument.activeElement)) {
        initial = commentDoc(p.value, { size: p.size ?? 16 });
        size = initial.size;
        docToDom(initial, editor);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      root.remove();
    },
  };
}
