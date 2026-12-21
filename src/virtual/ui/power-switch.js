import { el, t } from './bridge/editor-ui.mjs';
import { errorText } from './labels.js';

export function createPowerSwitch({ api, store, notify }) {
  const ac = new AbortController();
  const knob = el('span', 'power-switch-knob', {}, el('span', 'mdi mdi-power', { 'aria-hidden': 'true' }));
  const button = el('button', 'power-switch', { type: 'button', role: 'switch', 'aria-label': t('Virtual') }, el('span', 'power-switch-track', {}, knob));
  let busy = false;
  let destroyed = false;

  const on = () => store.state.enabled === true;
  function update() {
    if (destroyed) return;
    const known = typeof store.state.enabled === 'boolean';
    button.setAttribute('aria-checked', String(on()));
    button.disabled = busy || !known;
    button.title = on() ? t('Virtual ausschalten') : t('Virtual einschalten');
  }

  button.addEventListener('click', async () => {
    if (busy || destroyed || typeof store.state.enabled !== 'boolean') return;
    const want = !on();
    const hadFocus = document.activeElement === button;
    busy = true;
    update();
    try {
      const r = await api.setEnabled(want);
      if (destroyed) return;
      if (typeof r?.enabled === 'boolean') store.state.enabled = r.enabled;
      if (r?.coupling) store.state.coupling = r.coupling;
    } catch (e) {
      if (destroyed) return;
      notify.setStatus(errorText(e), true);
    }
    busy = false;
    update();
    if (hadFocus && button.isConnected) button.focus();
  }, { signal: ac.signal });

  const off = store.on((ev) => { if (ev.kind === 'enabled' || ev.kind === 'load') update(); });
  update();

  return {
    element: button,
    update,
    destroy() { destroyed = true; off(); ac.abort(); button.remove(); },
  };
}
