import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { uiSelect } from '../../shared/ui/ui-select.js';
import { normalizeDpt } from '../../shared/core/dpt-spec.js';

const STEP_SIZES = ['100 %', '50 %', '25 %', '13 %', '6 %', '3 %', '2 %'];
export function dimKind(dpt) {
  const id = normalizeDpt(dpt, 'number');
  if (!id || id.split('.')[0] !== '3') return null;
  return id === '3.008' ? 'blinds' : 'dimming';
}

export function createDimKeys({ dpt = null, id = 'dim', press = async () => false, release: sendStop = async () => {} } = {}) {
  const select = uiSelect('tool-select write-value-step', { id: `${id}-step` }, STEP_SIZES.map((x, i) => ({ value: String(i + 1), label: x })));
  select.value = '1';
  const keys = el('span', 'write-value-keys');
  let kind = null;
  let held = null;
  let stopping = false;
  let destroyed = false;
  function down(btn, dir) {
    if (held || stopping || destroyed) return;
    btn.classList.add('is-pressed');
    let ok;
    try { ok = Promise.resolve(press((dir << 3) | Number(select.value))).then((v) => !!v, () => false); } catch { ok = Promise.resolve(false); }
    held = { btn, dir, ok };
  }
  async function release() {
    if (!held) return;
    const { btn, dir, ok } = held;
    held = null;
    stopping = true;
    btn.classList.remove('is-pressed');
    try { if (await ok) await sendStop(dir << 3); } catch { } finally { stopping = false; }
  }
  const life = new AbortController();
  const stop = () => { release(); };
  document.addEventListener('pointerup', stop, { signal: life.signal, capture: true });
  document.addEventListener('pointercancel', stop, { signal: life.signal, capture: true });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') release(); }, { signal: life.signal, capture: true });
  window.addEventListener('blur', stop, { signal: life.signal });
  const stepButton = (dir, icon, text) => {
    const b = el('button', 'msg-btn write-value-key', { type: 'button', title: text, 'data-dir': String(dir) }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text }));
    b.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); down(b, dir); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { if (held?.btn === b) release(); });
    b.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) down(b, dir); if (e.key === ' ' || e.key === 'Enter') e.preventDefault(); });
    b.addEventListener('keyup', (e) => { if ((e.key === ' ' || e.key === 'Enter') && held?.btn === b) release(); });
    b.addEventListener('blur', () => { if (held?.btn === b) release(); });
    return b;
  };
  function update(next) {
    const k = dimKind(next);
    if (k === kind) return k;
    release();
    kind = k;
    if (!k) { keys.replaceChildren(); return k; }
    const blinds = k === 'blinds';
    keys.replaceChildren(stepButton(0, blinds ? 'arrow-up' : 'brightness-5', blinds ? t('Auf') : t('Dunkler')), stepButton(1, blinds ? 'arrow-down' : 'brightness-7', blinds ? t('Ab') : t('Heller')));
    return k;
  }
  update(dpt);
  return { select, keys, element: keys, update, release, destroy: () => { if (destroyed) return; release(); destroyed = true; life.abort(); } };
}
