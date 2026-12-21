import { el } from './dom.js';
import { t } from './i18n.js';

const openDialogs = { count: 0 };
export const openDialogCount = () => openDialogs.count;

export const DIALOG_KINDS = ['question', 'danger', 'warning', 'error', 'info'];

const DEFAULT_ICON = { question: 'help-circle-outline', danger: 'delete-outline', warning: 'alert-outline', error: 'alert-circle-outline', info: 'information-outline' };
export const defaultIcon = (kind) => DEFAULT_ICON[kind] ?? DEFAULT_ICON.info;
export const defaultTitle = (kind) => ({ question: t('Rückfrage'), danger: t('Achtung'), warning: t('Warnung'), error: t('Fehler'), info: t('Hinweis') })[kind] ?? t('Hinweis');

export function kindFromIcon(icon, fallback = 'question') {
  if (!icon) return fallback;
  if (/^help/.test(icon)) return 'question';
  if (/^(alert-outline|flash-alert-outline)$/.test(icon)) return 'warning';
  if (/^delete/.test(icon)) return 'danger';
  if (/^alert-circle/.test(icon)) return 'error';
  if (/^information/.test(icon)) return 'info';
  return fallback;
}

export function createDialogFrame({ kind = 'info', size = 'm', title = '', icon = '', text = false, closable = true, onCancel, bar = false, className = '', enterSubmits = true, escape = true } = {}) {
  let cur = DIALOG_KINDS.includes(kind) ? kind : 'info';
  const dialog = el('dialog', 'dlg');
  const iconEl = el('span', 'dlg-icon mdi', { 'aria-hidden': 'true' });
  const titleEl = el('h2', 'dlg-title');
  const closeBtn = el('button', 'dlg-close', { type: 'button', tabindex: '-1', title: t('Schließen'), 'aria-label': t('Schließen') }, el('span', 'mdi mdi-close'));
  const head = el('div', 'dlg-head', {}, iconEl, titleEl, ...(closable ? [closeBtn] : []));
  const barEl = bar ? el('div', 'dlg-bar') : null;
  const body = el('div', 'dlg-body' + (text ? ' is-text' : ''));
  const statusEl = el('span', 'dlg-status');
  const foot = el('div', 'dlg-foot', {}, statusEl);
  dialog.append(head, ...(barEl ? [barEl] : []), body, foot);

  let iconName = icon;
  let titleText = title;
  const sizeKey = ['s', 'm', 'l', 'xl'].includes(size) ? size : 'm';
  dialog.classList.add(...className.split(/\s+/).filter(Boolean));
  const apply = () => {
    dialog.classList.remove(...DIALOG_KINDS.map((k) => `is-${k}`));
    dialog.classList.add('dlg', `dlg--${sizeKey}`, `is-${cur}`);
    dialog.classList.toggle('is-fixed', !closable);
    iconEl.className = `dlg-icon mdi mdi-${iconName || defaultIcon(cur)}`;
    titleEl.textContent = titleText || defaultTitle(cur);
    dialog.setAttribute('aria-label', titleEl.textContent);
  };
  apply();

  let locked = false;
  const discardable = () => closable && !locked;
  const cancel = (source) => { if (discardable()) onCancel?.(source); };
  closeBtn.addEventListener('click', () => cancel('close'));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (escape) cancel('esc'); });
  let ended = true;
  const reopen = () => { if (!ended && dialog.isConnected && !dialog.open) { try { dialog.showModal(); } catch { } } };
  dialog.addEventListener('close', () => {
    if (ended || dialog.open) return;
    if (!discardable()) { reopen(); return; }
    onCancel?.('esc');
    reopen();
  });

  const snapPixels = () => {
    if (!dialog.open) return;
    for (const k of ['left', 'right', 'top', 'bottom']) dialog.style[k] = '';
    const r = dialog.getBoundingClientRect();
    const dx = Math.round(r.left) - r.left;
    const dy = Math.round(r.top) - r.top;
    if (dx || dy) {
      dialog.style.left = `${dx}px`; dialog.style.right = `${-dx}px`;
      dialog.style.top = `${dy}px`; dialog.style.bottom = `${-dy}px`;
    }
  };
  let observer = null;

  const footButtons = () => [...foot.querySelectorAll('button')].filter((b) => !statusEl.contains(b));
  const buttons = () => footButtons().filter((b) => !b.disabled);
  dialog.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const btns = buttons();
      const i = btns.indexOf(active);
      if (i < 0 || btns.length < 2) return;
      e.preventDefault();
      btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length].focus();
    } else if (e.key === 'Tab') {
      const sel = 'button, [href], input, select, textarea, [tabindex]';
      const laidOut = dialog.getClientRects().length > 0;
      const all = [...dialog.querySelectorAll(sel)].filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && !n.hidden && (!laidOut || n.getClientRects().length > 0));
      const items = all.filter((n) => {
        if (n.type !== 'radio' || !n.name) return true;
        const group = all.filter((o) => o.type === 'radio' && o.name === n.name && o.form === n.form);
        return n === (group.find((o) => o.checked) ?? group[0]);
      });
      if (!items.length) { e.preventDefault(); return; }
      let i = items.indexOf(active);
      if (i < 0 && active?.type === 'radio' && active.name) i = items.findIndex((o) => o.type === 'radio' && o.name === active.name && o.form === active.form);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i < 0 || i === items.length - 1 ? 0 : i + 1);
      e.preventDefault();
      items[next].focus();
    } else if (e.key === 'Enter' && enterSubmits && active && active.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(active.type)) {
      const primary = foot.querySelector('.is-primary');
      if (primary && !primary.disabled) { e.preventDefault(); primary.click(); }
    }
  });

  const focusDefault = () => (buttons().find((b) => b.classList.contains('is-primary')) ?? buttons()[0])?.focus();

  return {
    dialog, head, iconEl, titleEl, closeBtn, bar: barEl, body, foot, statusEl,
    get kind() { return cur; },
    setKind(next) { cur = DIALOG_KINDS.includes(next) ? next : cur; apply(); },
    setTitle(next) { titleText = next ?? ''; apply(); },
    setIcon(next) { iconName = next ?? ''; apply(); },
    get locked() { return locked; },
    setLocked(value) { locked = !!value; closeBtn.hidden = locked || !closable; },
    setStatus(value) { if (value instanceof Node) statusEl.replaceChildren(value); else statusEl.textContent = value ?? ''; },
    setButtons(nodes) { foot.replaceChildren(statusEl, ...nodes); return nodes; },
    focusDefault,
    open(host = document.body) {
      host.append(dialog);
      if (ended) openDialogs.count += 1;
      ended = false;
      dialog.showModal();
      snapPixels();
      if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(snapPixels); observer.observe(dialog); observer.observe(document.documentElement); }
    },
    close() {
      if (!ended) openDialogs.count = Math.max(0, openDialogs.count - 1);
      ended = true;
      observer?.disconnect(); observer = null;
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}
