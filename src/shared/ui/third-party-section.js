import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { isProductSearchToken, PRODUCT_SEARCH_URL } from '../core/product-search-token.js';

export function renderThirdPartySection(ctx, { sectionHead, saveSettings, loadSettings }) {
  const isSet = () => loadSettings().productSearchTokenSet === true;
  const input = el('input', 'project-input settings-token-input', { id: 'settings-product-search-token', type: 'password', spellcheck: 'false', 'aria-label': t('Token'), ...NO_AUTOFILL });
  const saveIcon = el('span', 'mdi mdi-key-plus', { 'aria-hidden': 'true' });
  const saveText = el('span', '', {});
  const saveBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'product-search-token-save', disabled: true }, saveIcon, saveText);
  const removeBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'product-search-token-remove' }, el('span', 'mdi mdi-key-remove', { 'aria-hidden': 'true' }), el('span', '', { text: t('Token entfernen') }));
  const stateIcon = el('span', 'mdi settings-token-icon', { 'aria-hidden': 'true' });
  const stateText = el('span', '', {});
  const state = el('span', 'settings-token-state', { 'data-role': 'product-search-token-state', role: 'status' }, stateIcon, stateText);
  let shown = null;
  let checking = false;
  let unknown = false;
  let tip = '';
  let seq = 0;

  const paintState = () => {
    let kind = shown ?? 'none';
    let icon = 'mdi-minus-circle-outline';
    let text = t('Nicht hinterlegt');
    if (!isSet()) { kind = 'none'; shown = 'none'; }
    else if (checking) { kind = 'checking'; icon = 'mdi-loading mdi-spin'; text = ''; }
    else if (shown === 'valid') { icon = 'mdi-check-circle'; text = t('Gültig'); }
    else if (shown === 'invalid') { icon = 'mdi-alert-circle'; text = t('Ungültig'); }
    else if (unknown) { kind = 'unknown'; icon = 'mdi-help-circle-outline'; text = ''; tip = t('Nicht prüfbar – Dienst nicht erreichbar'); }
    state.dataset.state = kind;
    state.title = kind === 'unknown' || kind === 'valid' ? tip : '';
    const cls = `mdi settings-token-icon ${icon}`;
    if (stateIcon.className !== cls) stateIcon.className = cls;
    stateText.textContent = text;
  };
  const runCheck = async (force = false) => {
    if (!isSet()) { paintState(); return; }
    const mine = ++seq;
    checking = true; paintState();
    let r = null;
    try { r = await ctx.config.api.productSearch.check({ force }); } catch { r = { state: 'unreachable' }; }
    if (mine !== seq) return;
    checking = false;
    tip = '';
    if (r?.state === 'active') { shown = 'valid'; unknown = false; }
    else if (r?.state === 'limit') { shown = 'valid'; unknown = false; tip = r.resetAt ? t('Tageskontingent erschöpft (zurückgesetzt am {reset} UTC)', { reset: r.resetAt }) : t('Tageskontingent erschöpft'); }
    else if (r?.state === 'invalid') { shown = 'invalid'; unknown = false; }
    else if (r?.state === 'none') { shown = 'none'; unknown = false; }
    else if (shown === null || shown === 'none') unknown = true;
    paintState();
  };

  const sync = () => {
    const set = isSet();
    input.placeholder = set ? t('Token hinterlegt – zum Ändern neuen Token eingeben') : 'rk_…';
    removeBtn.disabled = !set;
    saveBtn.disabled = !input.value.trim();
    saveText.textContent = set ? t('Token ersetzen') : t('Token hinterlegen');
    saveIcon.className = `mdi ${set ? 'mdi-key-change' : 'mdi-key-plus'}`;
    paintState();
  };
  const done = (recheck = false) => (ok, failText) => {
    if (!ok) ctx.setStatus?.(failText, true);
    if (ok) input.value = '';
    if (ok && recheck) { shown = null; unknown = false; }
    if (ok && !recheck) { seq++; checking = false; shown = 'none'; unknown = false; }
    sync();
    if (ok && recheck) runCheck(true);
  };
  const save = () => {
    const value = input.value.trim();
    if (!value) return;
    if (!isProductSearchToken(value)) { ctx.setStatus?.(t('Ungültiger Token: er beginnt mit „rk_“ und enthält keine Leerzeichen.'), true); return; }
    saveSettings({ productSearchToken: value }, done(true));
  };
  saveBtn.addEventListener('click', save);
  input.addEventListener('input', sync);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  removeBtn.addEventListener('click', () => { if (isSet()) saveSettings({ productSearchToken: null }, done()); });
  sync();
  runCheck();

  return el('section', 'settings-section settings-third-party', { 'data-section': 'third-party-product-search' },
    sectionHead('database-search-outline', t('KNX Product Search Database')),
    el('div', 'project-setting', {},
      el('label', 'project-setting-label', { for: 'settings-product-search-token', text: t('Token') }),
      el('p', 'settings-hint', { text: t('Persönlicher Schlüssel (nur lesend, beginnt mit „rk_“) für KNX Product Search Database, {url}. Er wird nur in den Einstellungen dieses Editors auf dem Server gespeichert und nie angezeigt. Mit Token bietet der Dialog „Online-Katalog“ die Quelle „KNX Product Search Database“ an. Es gelten die Nutzungsbedingungen des Betreibers: eigener Schlüssel, Kontingent des Kontos, kein Massen-Download.', { url: PRODUCT_SEARCH_URL }) }),
      el('div', 'settings-token-row', {}, input, saveBtn, removeBtn, state)));
}
