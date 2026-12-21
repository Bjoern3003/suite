import { createContextMenu, MENU_EXTRAS_EVENT } from './context-menu.js';
import { t } from './i18n.js';
import { formatShortcut } from './keys.js';

const MENUS = '.topology-menu, .col-menu, .tool-menu, .home-menu';
const TEXT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);
const NO_COPY = 'button, [role=button], [role=menuitem]';
const BUTTONS = 'button, [role=button], [role=tab]';
const MAX_UP = 3;
const MAX_TEXT = 10000;
const NO_LEAF = 'input, textarea, .ui-sel, button, table, ul, ol, dl, [role=tree], [role=list], [role=listbox]';

export function elementText(node) {
  const raw = (node?.innerText ?? node?.textContent ?? '');
  return raw.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

export function textField(target) {
  const f = target?.closest?.('input, textarea');
  if (!f) return null;
  if (f.tagName === 'TEXTAREA') return f;
  return TEXT_TYPES.has((f.getAttribute('type') ?? 'text').toLowerCase()) ? f : null;
}

export function rowTextCell(tr) {
  for (const c of tr?.cells ?? []) {
    const copy = c.cloneNode(true);
    for (const b of copy.querySelectorAll(NO_COPY)) b.remove();
    if (copy.textContent.trim()) return c;
  }
  return null;
}

export function selText(sel) {
  const opt = sel.selectedOptions?.[0];
  const own = (opt?.text ?? opt?.textContent ?? '').trim();
  if (own) return own;
  if (sel.classList?.contains('is-placeholder')) return '';
  return elementText(sel.querySelector?.('.ui-sel-text')).trim();
}

export function buttonText(btn) {
  return elementText(btn) || (btn.getAttribute('aria-label') ?? '').trim() || (btn.getAttribute('title') ?? btn.dataset.tooltipTitle ?? '').trim();
}

export function targetText(target) {
  if (!target?.closest || target.closest(MENUS)) return '';
  const d = target.closest('[data-copy]');
  if (d) return d.dataset.copy.trim();
  const sel = target.closest('.ui-sel');
  if (sel) return selText(sel);
  if (target.closest('[role=menuitem]')) return '';
  const btn = target.closest(BUTTONS);
  if (btn) return buttonText(btn);
  const cell = target.closest('td, th');
  if (cell) return elementText(cell);
  if (target.matches('tr')) { const c = rowTextCell(target); return c ? elementText(c) : ''; }
  const node = target.closest('.tree-item, .topology-row');
  if (node) return elementText(node.querySelector('.tree-label, .topology-label') ?? node);
  let x = target;
  for (let i = 0; x && i <= MAX_UP && x !== document.body && x !== document.documentElement; i++, x = x.parentElement) {
    if ([...x.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) {
      const text = elementText(x);
      return text.length <= MAX_TEXT ? text : '';
    }
    if (x.querySelector(NO_LEAF)) continue;
    const text = elementText(x);
    if (text && !text.includes('\n') && text.length <= 200) return text;
  }
  return '';
}

function selectedTextAt(target, pt) {
  try {
    const sel = getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!text || !sel.rangeCount) return '';
    const range = sel.getRangeAt(0);
    const rects = pt ? [...(range.getClientRects?.() ?? [])] : [];
    if (rects.length) return rects.some((r) => pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom) ? text : '';
    return target && range.intersectsNode(target) ? text : '';
  } catch { return ''; }
}

function fieldRange(f) {
  try { return f.selectionStart == null ? null : { start: f.selectionStart, end: f.selectionEnd }; } catch { return null; }
}

export async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { }
  const prev = document.activeElement;
  const range = prev && fieldRange(prev);
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.setAttribute('aria-hidden', 'true');
  Object.assign(ta.style, { position: 'fixed', left: '-10000px', top: '0', opacity: '0' });
  (prev?.closest?.('dialog[open]') ?? document.body).append(ta);
  let ok = false;
  try { ta.select(); ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  if (prev && prev !== document.body) {
    prev.focus?.({ preventScroll: true });
    if (range) try { prev.setSelectionRange(range.start, range.end); } catch { }
  }
  return ok;
}

function fieldItems({ editable, secret, hasSel, hasRange, hasValue, canPaste, value }) {
  return [
    { action: 'undo', icon: 'undo', label: t('Rückgängig'), shortcut: 'undo', disabled: !editable },
    { action: 'redo', icon: 'redo', label: t('Wiederholen'), shortcut: 'redo', disabled: !editable },
    { separator: true },
    { action: 'cut', icon: 'content-cut', label: t('Ausschneiden'), shortcut: 'mod+x', disabled: !editable || secret || !hasRange || !hasSel },
    { action: 'copy', icon: 'content-copy', label: t('Kopieren'), shortcut: 'mod+c', disabled: secret || !hasSel },
    { action: 'copy-text', icon: 'alphabetical-variant', label: t('Text kopieren'), disabled: secret || !hasValue,
      ...(!secret && hasValue && { title: value.length > 200 ? `${value.slice(0, 200)}…` : value }) },
    { action: 'paste', icon: 'content-paste', label: t('Einfügen'), shortcut: 'mod+v', disabled: !canPaste,
      title: editable && !canPaste ? t('Der Browser erlaubt hier keinen Zugriff auf die Zwischenablage – {key} verwenden', { key: formatShortcut('mod+v') }) : '' },
    { action: 'delete', icon: 'delete-outline', label: t('Löschen'), shortcut: 'delete', disabled: !editable || !hasRange || !hasSel },
    { separator: true },
    { action: 'select-all', icon: 'select-all', label: t('Alles markieren'), shortcut: 'mod+a', disabled: !hasValue },
  ];
}

export function richField(target) {
  return target?.closest?.('.rich-editor, [contenteditable]:not([contenteditable="false"])') ?? null;
}

export async function copyLinkWithNote(link, status) {
  const ok = await writeClipboard(link);
  if (ok) status?.(t('Link kopiert.'));
  else status?.(t('Kopieren nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.'), true);
  return ok;
}

export function createAppContextMenu({ onStatus, linkFor } = {}) {
  let alive = true;
  let current = null;
  let clearTimer = 0;
  let point = null;
  let viaKey = false;
  const ac = new AbortController();
  const menu = createContextMenu();
  const status = (msg, err) => onStatus?.(msg, err);

  async function copy(text) {
    if (!text) return;
    if (await writeClipboard(text)) status(t('Kopiert.'));
    else status(t('Kopieren nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.'), true);
  }

  function insert(f, text, range) {
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
    if (ok) return;
    if (range) f.setRangeText(text, range.start, range.end, 'end'); else f.value = text;
    f.dispatchEvent(new Event('input', { bubbles: true }));
    f.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fieldEntries(f) {
    const range = fieldRange(f);
    const editable = !f.readOnly && !f.disabled;
    const secret = f.type === 'password';
    const value = f.value ?? '';
    const sel = range ? value.slice(range.start, range.end) : value;
    const canPaste = editable && !!navigator.clipboard?.readText;
    const items = fieldItems({ editable, secret, hasSel: !!sel, hasRange: !!range, hasValue: !!value, canPaste, value });
    const restore = () => {
      f.focus({ preventScroll: true });
      if (!range) f.select();
      else try { f.setSelectionRange(range.start, range.end); } catch { }
    };
    const run = async (action) => {
      if (action === 'copy') await copy(sel);
      else if (action === 'copy-text') await copy(value);
      else if (action === 'undo' || action === 'redo') {
        f.focus({ preventScroll: true });
        if (range) try { f.setSelectionRange(range.start, range.end); } catch { }
        try { document.execCommand(action); } catch { }
      } else if (action === 'delete') {
        restore();
        insert(f, '', range);
      } else if (action === 'cut') {
        if (!(await writeClipboard(sel))) { status(t('Ausschneiden nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.'), true); return; }
        restore();
        insert(f, '', range);
        status(t('Ausgeschnitten.'));
      } else if (action === 'paste') {
        let text;
        try { text = await navigator.clipboard.readText(); } catch {
          status(t('Einfügen nicht möglich – der Browser erlaubt keinen Zugriff auf die Zwischenablage. Bitte {key} verwenden.', { key: formatShortcut('mod+v') }), true);
          restore();
          return;
        }
        restore();
        insert(f, text, range);
      } else if (action === 'select-all') { f.focus({ preventScroll: true }); f.select(); }
    };
    return { items, run };
  }

  function richEntries(ed) {
    const editable = ed.getAttribute('contenteditable') !== null && ed.getAttribute('contenteditable') !== 'false';
    const value = (ed.innerText ?? ed.textContent ?? '').trim();
    let saved = null;
    let sel = '';
    try {
      const g = getSelection();
      if (g?.rangeCount && ed.contains(g.getRangeAt(0).commonAncestorContainer)) { saved = g.getRangeAt(0).cloneRange(); sel = g.toString(); }
    } catch { saved = null; }
    const canPaste = editable && !!navigator.clipboard?.readText;
    const items = fieldItems({ editable, secret: false, hasSel: !!sel, hasRange: true, hasValue: !!value, canPaste, value });
    const restore = () => {
      ed.focus({ preventScroll: true });
      if (!saved) return;
      try { const g = getSelection(); g.removeAllRanges(); g.addRange(saved); } catch { }
    };
    const run = async (action) => {
      if (action === 'copy') await copy(sel);
      else if (action === 'copy-text') await copy(value);
      else if (action === 'cut') {
        if (!(await writeClipboard(sel))) { status(t('Ausschneiden nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.'), true); return; }
        restore();
        document.execCommand('delete');
        status(t('Ausgeschnitten.'));
      } else if (action === 'delete') { restore(); document.execCommand('delete'); }
      else if (action === 'undo' || action === 'redo') { restore(); try { document.execCommand(action); } catch { } }
      else if (action === 'select-all') { restore(); document.execCommand('selectAll'); }
      else if (action === 'paste') {
        let text;
        try { text = await navigator.clipboard.readText(); } catch {
          status(t('Einfügen nicht möglich – der Browser erlaubt keinen Zugriff auf die Zwischenablage. Bitte {key} verwenden.', { key: formatShortcut('mod+v') }), true);
          restore();
          return;
        }
        restore();
        const ev = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: { getData: (type) => (type === 'text/plain' ? text : '') } });
        if (ed.dispatchEvent(ev)) try { document.execCommand('insertText', false, text); } catch { }
      }
    };
    return { items, run };
  }

  function textEntries(target) {
    const text = targetText(target);
    const items = [];
    const cell = !!target.closest?.('td, th, tr');
    const marked = cell ? '' : selectedTextAt(target, point);
    const what = marked || text;
    if (what) items.push({ action: 'copy', icon: 'alphabetical-variant', label: t('Text kopieren'), title: what.length > 200 ? `${what.slice(0, 200)}…` : what, ...(marked && { shortcut: 'mod+c' }) });
    let link = null;
    if (text && linkFor) try { link = linkFor(target); } catch { link = null; }
    if (typeof link === 'string' && link) items.push({ action: 'copy-link', icon: 'link-variant', label: t('Link kopieren') });
    else if (link?.hint) items.push({ action: 'copy-link', icon: 'link-variant', label: t('Link kopieren'), disabled: true, title: link.hint });
    const run = async (action) => {
      if (action !== 'copy-link') { await copy(marked || text); return; }
      await copyLinkWithNote(link, status);
    };
    return { items, run };
  }

  function entries(target) {
    if (!target?.closest || target.closest(MENUS)) return { items: [], run: null };
    const f = textField(target);
    if (f) return fieldEntries(f);
    const rich = richField(target);
    return rich ? richEntries(rich) : textEntries(target);
  }

  function open(target, x, y) {
    if (!alive) return null;
    if (Number.isFinite(x) && Number.isFinite(y) && !viaKey) point = { x, y };
    return menu.open([], x, y, null, { target });
  }

  function keyTarget() {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return null;
    if (textField(a) || richField(a)) return a;
    return a.querySelector?.('.is-selected, .selected, [aria-selected="true"]') ?? a;
  }

  const o = { signal: ac.signal };
  function fromKeyboard(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const target = keyTarget();
    if (!target || !alive) return;
    target.scrollIntoView?.({ block: 'nearest' });
    const r = target.getBoundingClientRect();
    const x = Math.round(r.left + Math.min(r.width / 2, 16));
    const y = Math.round(r.top + Math.min(r.height, 24));
    viaKey = true;
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: x, clientY: y }));
  }
  window.addEventListener('contextmenu', (e) => {
    if (e.isTrusted && e.button !== 2 && !e.ctrlKey) { fromKeyboard(e); return; }
    current = e.target;
    point = viaKey ? null : { x: e.clientX, y: e.clientY };
    viaKey = false;
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => { current = null; point = null; }, 0);
  }, { ...o, capture: true });
  document.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (!alive || target?.closest?.(MENUS)) return;
    open(target, e.clientX, e.clientY);
  }, o);
  document.addEventListener(MENU_EXTRAS_EVENT, (e) => {
    const ext = e.detail;
    if (!alive || !ext) return;
    ext.target ??= current;
    const { items, run } = entries(ext.target);
    if (!items.length) return;
    ext.items.push(...items);
    ext.run = run;
  }, o);

  return {
    open,
    close: () => menu.close(),
    destroy() {
      if (!alive) return;
      alive = false;
      clearTimeout(clearTimer);
      menu.destroy();
      ac.abort();
    },
  };
}
