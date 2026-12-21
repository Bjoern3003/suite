const TEXT_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);
const FIELD = 'input, textarea, [contenteditable]';

function defaultEffect(allowed = 'uninitialized') {
  const a = allowed.toLowerCase();
  if (a === 'all' || a === 'uninitialized') return 'copy';
  return ['move', 'copy', 'link'].find((x) => a.includes(x)) ?? 'none';
}

export function createDragCursor(win = window, { files = true, nativeFields = false } = {}) {
  const ctl = new AbortController();
  const { signal } = ctl;
  let last = null;
  let entered = null;
  let own = false;
  let dropNative = false;
  const hasFiles = (dt) => [...(dt.types ?? [])].includes('Files');

  function nativeText(e) {
    const dt = e.dataTransfer;
    if (!nativeFields || own || !dt || hasFiles(dt) || ![...(dt.types ?? [])].some((x) => x === 'text/plain' || x === 'text/uri-list')) return false;
    const node = e.target?.nodeType === 3 ? e.target.parentElement : e.target;
    const field = node?.closest?.(FIELD);
    if (!field || field.disabled || field.readOnly || field.getAttribute('contenteditable') === 'false') return false;
    return field.tagName !== 'INPUT' || TEXT_INPUTS.has(field.type);
  }

  const capture = { capture: true, signal };
  win.addEventListener('dragstart', (e) => { own = e.target?.getAttribute?.('draggable') === 'true'; last = null; }, capture);
  win.addEventListener('dragend', () => { own = false; last = null; entered = null; }, capture);
  win.addEventListener('pointerdown', () => { own = false; }, capture);
  win.addEventListener('dragover', (e) => {
    if (!e.dataTransfer) return;
    e.dataTransfer.dropEffect = defaultEffect(e.dataTransfer.effectAllowed);
    last = e;
    entered = null;
  }, capture);
  win.addEventListener('dragover', (e) => {
    const dt = e.dataTransfer;
    if (!dt || e.defaultPrevented) return;
    if (files && hasFiles(dt)) { e.preventDefault(); return; }
    if (nativeText(e)) return;
    e.preventDefault();
    dt.dropEffect = 'none';
  }, { signal });
  win.addEventListener('dragenter', (e) => {
    const dt = e.dataTransfer;
    if (!dt || nativeText(e)) return;
    if (!last) {
      if (files && hasFiles(dt)) { e.preventDefault(); dt.dropEffect = defaultEffect(dt.effectAllowed); }
      return;
    }
    const effect = last.defaultPrevented ? last.dataTransfer.dropEffect : 'none';
    if (effect === 'none' && !hasFiles(dt)) return;
    e.preventDefault();
    dt.dropEffect = effect;
    entered = { dt, effect: dt.dropEffect };
  }, { signal });
  win.addEventListener('dragenter', () => { entered = null; }, capture);
  win.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) { last = null; entered = null; return; }
    if (entered && e.dataTransfer === entered.dt) e.dataTransfer.dropEffect = entered.effect;
  }, { signal });
  win.addEventListener('drop', (e) => { dropNative = nativeText(e); last = null; entered = null; own = false; }, capture);
  if (!files) win.addEventListener('drop', (e) => { if (!e.defaultPrevented && !dropNative) e.preventDefault(); }, { signal });

  return { destroy: () => ctl.abort() };
}
