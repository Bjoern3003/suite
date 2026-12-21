import { el } from './dom.js';
import { t, uiLang, locale } from './i18n.js';
import { viewStorage } from '../platform/view-storage.js';
import { createContextMenu } from './context-menu.js';

const TYPE_ICON = { full: 'arrow-down-bold', partial: 'arrow-down-bold-outline', ia: 'identifier', iaFull: 'download-multiple', unload: 'arrow-up-bold', factory: 'factory', restart: 'restart', online: 'swap-vertical-bold', info: 'information-outline' };
const STATUS_ICON = { running: 'progress-download', ask: 'gesture-tap-button', error: 'alert-circle', queued: 'timer-sand-empty' };
const DONE_ICON = { done: 'check-circle', error: 'alert-circle', cancelled: 'cancel', skipped: 'minus-circle-outline' };
const mdi = (name, cls = '') => el('span', `mdi mdi-${name}${cls ? ` ${cls}` : ''}`, { 'aria-hidden': 'true' });
const FLAG_KEY = 'openknx.ops.unseenError';
const flag = {
  get() { try { return viewStorage()?.getItem(FLAG_KEY) === '1'; } catch { return false; } },
  set(on) { try { if (on) viewStorage()?.setItem(FLAG_KEY, '1'); else viewStorage()?.removeItem(FLAG_KEY); } catch { } },
};

export function createOpsPanel(host, props) {
  let p = { ...props };
  let alive = true;
  let tab = 'active';
  let wasIdle = true;
  const root = el('div', 'ops-panel');
  host.append(root);
  const ac = new AbortController();
  const menu = createContextMenu();
  let off = null;
  let serialAll = false;
  const knownErrors = new Set();
  let seenHistory = false;

  const tabBtn = (id, icon, text) => el('button', 'ops-tab', { type: 'button', role: 'tab', id: `ops-tab-${id}`, 'data-tab': id }, mdi(icon), el('span', 'ops-tab-text', { text }), el('span', 'tab-badge'));
  const tabs = el('div', 'ops-tabs', { role: 'tablist', 'aria-label': t('Operationen') }, tabBtn('active', 'play-outline', t('Laufend')), tabBtn('history', 'check-all', t('Verlauf')));
  const list = el('div', 'ops-list', { role: 'tabpanel' });
  const action = el('button', 'ops-action ops-action-main tool-btn', { type: 'button' });
  const okAction = el('button', 'ops-action ops-action-done tool-btn', { type: 'button' }, mdi('broom'), el('span', 'ops-btn-text', { text: t('Erfolgreiche entfernen') }));
  const foot = el('div', 'ops-foot', {}, action);
  root.append(tabs, list, foot);

  const pick = (id) => { tab = id; render(); };
  tabs.addEventListener('click', (e) => { const b = e.target.closest?.('.ops-tab'); if (b) pick(b.dataset.tab); }, { signal: ac.signal });
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    pick(tab === 'active' ? 'history' : 'active');
    tabs.querySelector(`[data-tab="${tab}"]`)?.focus();
  }, { signal: ac.signal });
  const scope = () => ({ project: p.project?.() ?? undefined });
  action.addEventListener('click', () => { if (tab === 'active') (p.ops.cancelAll ?? p.ops.cancel)(scope()); else p.ops.clearHistory(scope()); }, { signal: ac.signal });

  okAction.addEventListener('click', () => p.ops.clearDone?.(scope()), { signal: ac.signal });

  const hhmmss = (ms) => { const d = new Date(ms); const z = (n) => String(n).padStart(2, '0'); return `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
  const durText = (ms) => {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return t('{n} s', { n: sec });
    const z = (n) => String(n).padStart(2, '0');
    return sec < 3600 ? t('{dur} min', { dur: `${Math.floor(sec / 60)}:${z(sec % 60)}` }) : `${Math.floor(sec / 3600)}:${z(Math.floor(sec / 60) % 60)}:${z(sec % 60)}`;
  };
  const yesText = (until) => (until ? t('Ja [{n}s]', { n: Math.max(0, Math.ceil((until - Date.now()) / 1000)) }) : t('Ja'));
  const pctOf = (r) => (r.fraction === null || r.fraction === undefined ? 0 : Math.round(r.fraction * 100));
  const timeNodes = (start, end) => (start
    ? [el('span', 'ops-time', { 'data-start': String(start), ...(end ? { 'data-end': String(end) } : {}), title: t('Start {time} · Dauer {dur}', { time: hhmmss(start), dur: durText((end ?? Date.now()) - start) }), text: durText((end ?? Date.now()) - start) })]
    : []);

  function card(cls, icon, data, r, { pct, text, right, extra = [] }) {
    const x = el('div', 'ops-x', {},
      el('div', 'ops-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': r.label }, el('span', 'ops-bar-fill', { style: `width:${pct}%` })),
      el('div', `ops-cur${r.waiting ? ' is-waiting' : ''}`, {}, el('span', 'ops-sub-text', { text, title: text })));
    return el('div', cls, data,
      mdi(icon, 'ops-job-ico'),
      el('div', 'ops-job-main', {},
        el('div', 'ops-title', { text: r.label, title: r.label }),
        el('div', 'ops-job-su', {}, mdi(TYPE_ICON[r.type] ?? 'arrow-down-bold'), el('span', 'ops-kind', { text: r.kindText, title: r.kindText }), ...(r.status === 'running' ? [el('span', 'ops-pct', { text: `${pct} %` })] : []), ...timeNodes(r.start, r.end))),
      right, x, ...extra);
  }

  const openBtn = (r) => {
    const b = el('button', 'ops-open', { type: 'button', title: t('Ergebnis öffnen'), 'aria-label': t('Ergebnis öffnen') }, mdi('open-in-new'));
    b.addEventListener('click', () => p.ops.open?.(r.key), { signal: ac.signal });
    return b;
  };
  const openOnDblClick = (e, r) => {
    if (!r.canOpen) return;
    e.addEventListener('dblclick', (ev) => { if (!ev.target.closest?.('input, label, .ops-dismiss')) p.ops.open?.(r.key); }, { signal: ac.signal });
    e.addEventListener('contextmenu', (ev) => {
      if (ev.target.closest?.('input, label')) return;
      ev.preventDefault();
      menu.open([{ action: 'open', icon: 'open-in-new', label: t('Ergebnis öffnen'), gesture: 'dblclick' }], ev.clientX, ev.clientY, () => { if (alive) p.ops.open?.(r.key); }, { target: ev.target });
    }, { signal: ac.signal });
  };

  function jobCard(r) {
    const cancel = r.status === 'error'
      ? el('button', 'ops-dismiss', { type: 'button', title: t('Nach „Verlauf“ verschieben'), 'aria-label': t('Nach „Verlauf“ verschieben') }, mdi('close'))
      : el('button', 'ops-cancel', { type: 'button', title: t('Auftrag abbrechen'), 'aria-label': t('Auftrag abbrechen') }, mdi('close-circle-outline'));
    cancel.addEventListener('click', () => (r.status === 'error' ? p.ops.dismiss(r.key) : (p.ops.cancelJob ?? p.ops.cancel)(r.key)), { signal: ac.signal });
    cancel.disabled = !!r.locked;
    const extra = [];
    const pressing = !!r.waiting && !r.question;
    if (pressing) {
      const press = el('div', 'ops-press', {},
        mdi('gesture-tap-button', 'ops-press-ico'),
        el('div', 'ops-press-text', {}, el('b', '', { text: r.text }), el('span', '', { text: t('Danach geht es von selbst weiter.') })));
      if (r.serialOffer) {
        const use = el('button', 'btn ops-serial', { type: 'button', 'data-hint': t('Das Gerät über seine Seriennummer ansprechen, ohne die Programmiertaste zu drücken'), title: t('Das Gerät über seine Seriennummer ansprechen, ohne die Programmiertaste zu drücken') }, mdi('barcode'), el('span', 'ops-btn-text', { text: t('Seriennummer verwenden') }));
        const all = r.serialAll ? el('input', 'ui-checkbox ops-serial-all', { type: 'checkbox', checked: serialAll }) : null;
        all?.addEventListener('change', () => { serialAll = all.checked; }, { signal: ac.signal });
        use.disabled = !!r.locked;
        if (all) all.disabled = !!r.locked;
        use.addEventListener('click', () => p.ops.useSerial(r.key, { all: !!all?.checked }), { signal: ac.signal });
        press.append(el('div', 'ops-serial-row is-stack', {}, ...(all ? [el('label', 'ops-check', {}, all, el('span', '', { text: t('Für alle weiteren Aufträge') }))] : []), use));
      }
      extra.push(press);
    }
    if (r.question) {
      const q = r.question;
      const yes = el('button', 'btn is-primary ops-answer ops-answer-yes', { type: 'button' }, mdi('check'), el('span', 'ops-answer-text ops-btn-text', { text: yesText(q.until), ...(q.until ? { 'data-until': String(q.until) } : {}) }));
      const no = el('button', 'btn ops-answer ops-answer-no', { type: 'button' }, mdi('close'), el('span', 'ops-btn-text', { text: t('Nein') }));
      yes.disabled = no.disabled = !!r.locked;
      yes.addEventListener('click', () => p.ops.answer?.(r.key, true), { signal: ac.signal });
      no.addEventListener('click', () => p.ops.answer?.(r.key, false), { signal: ac.signal });
      const line = (label, value) => (value ? [el('span', 'ops-ask-label', { text: label }), el('span', 'ops-ask-value', { text: value })] : []);
      extra.push(el('div', 'ops-ask', {},
        el('div', 'ops-ask-text', { text: t('Das derzeit auf dem Gerät geladene Applikationsprogramm unterscheidet sich vom projektierten Applikationsprogramm') }),
        el('div', 'ops-ask-rows', {}, ...line(t('Gerät'), q.device), ...line(t('Projekt'), q.project)),
        el('div', 'ops-ask-text', { text: t('Möchten Sie das Applikationsprogramm überschreiben (dies kann einige Minuten dauern)?') }),
        el('div', 'ops-serial-row', {}, yes, no)));
    }
    extra.push(...fallbackHint(r.connection), ...(r.usbHints ?? []).map((text) => el('div', 'ops-hint', { text })));
    const open = openKeys.has(r.key);
    if (open) extra.push(details(r));
    const e = card(`ops-job is-${r.status}${pressing ? ' is-waiting' : ''} is-fin`, STATUS_ICON[r.status] ?? 'progress-download', { 'data-device': r.deviceId, 'data-key': r.key, 'aria-expanded': String(open) }, r, { pct: pctOf(r), text: r.text, right: r.canOpen ? el('span', 'ops-fin-actions', {}, openBtn(r), cancel) : cancel, extra });
    toggleOnClick(e, r.key);
    openOnDblClick(e, r);
    return e;
  }

  const openKeys = new Set();
  const connectionText = (c) => (c ? `${c.kind === 'routing' ? t('KNXnet/IP-Routing') : c.kind === 'usb' ? t('KNX-USB-Schnittstelle') : t('KNXnet/IP-Tunnel')}${c.name ? ` ${c.name}` : ''}${c.ia ? ` (${c.ia})` : ''}` : '–');
  const fallbackHint = (c) => (c?.chosen
    ? [el('div', 'ops-hint ops-conn-fallback', { text: t('Gewählte Verbindung „{chosen}“ nicht erreichbar – verwendet: {used}', { chosen: String(c.chosen).replace(/^(tunnel|routing|cloud|usb):/, ''), used: connectionText({ ...c, chosen: undefined }) }) })]
    : []);
  const detailRow = (label, value) => [el('span', 'ops-detail-label', { text: label }), el('span', 'ops-detail-value', { text: value })];

  const bytesRow = (r) => {
    const b = r.bytes;
    if (!b || r.status === 'running' || r.status === 'ask' || r.status === 'queued') return [];
    const num = (n) => Number(n).toLocaleString(locale());
    if (r.state === 'done') return detailRow(t('Übertragen:'), t('{n} Byte', { n: num(b.done) }));
    return b.total > 0 ? detailRow(t('Übertragen:'), t('{done} / {total} Byte', { done: num(b.done), total: num(b.total) })) : [];
  };
  const details = (r) => el('div', `ops-detail is-card${r.status === 'error' || r.state === 'error' ? ' is-error' : ''}`, {},
    ...detailRow(t('Verbindung:'), connectionText(r.connection)),
    ...(r.start ? detailRow(t('Zeitraum:'), `${hhmmss(r.start)} – ${r.end ? hhmmss(r.end) : '…'}`) : []),
    ...(r.apduText ? detailRow(t('APDU:'), r.apduText) : []),
    ...bytesRow(r),
    ...(r.at ? detailRow(t('Abbruch bei:'), r.at) : []),
    ...(r.log ?? []).flatMap((l) => detailRow(hhmmss(l.at), l.text)));
  const NO_TOGGLE = 'button, input, label, .ops-press, .ops-ask';
  let downOnControl = false;
  const toggleOnClick = (e, key) => {
    e.addEventListener('pointerdown', (ev) => { downOnControl = !!ev.target.closest?.(NO_TOGGLE); }, { signal: ac.signal });
    e.addEventListener('click', (ev) => {
      const blocked = downOnControl;
      downOnControl = false;
      if (blocked || ev.target.closest?.(NO_TOGGLE)) return;
      if (openKeys.has(key)) openKeys.delete(key); else openKeys.add(key);
      render();
    }, { signal: ac.signal });
  };

  const dismissBtn = (h) => {
    const b = el('button', 'ops-dismiss', { type: 'button', title: t('Aus dem Verlauf entfernen'), 'aria-label': t('Aus dem Verlauf entfernen') }, mdi('close'));
    b.disabled = !!h.locked;
    b.addEventListener('click', () => { openKeys.delete(h.key); p.ops.removeHistory?.(h.key); }, { signal: ac.signal });
    return b;
  };

  function historyCard(h) {
    const open = openKeys.has(h.key);
    const pct = h.state === 'done' ? 100 : Math.round((h.fraction ?? 0) * 100);
    const extra = [];
    if (h.hint) extra.push(el('div', 'ops-hint', { text: h.hint }));
    extra.push(...fallbackHint(h.connection));
    if (open) extra.push(details(h));
    const e = card(`ops-job is-${h.state} is-fin`, DONE_ICON[h.state] ?? 'help-circle-outline', { 'data-key': h.key, 'aria-expanded': String(open) }, { ...h, status: 'done' }, {
      pct, text: h.text, right: el('span', 'ops-fin-actions', {}, ...(h.canOpen ? [openBtn(h)] : []), dismissBtn(h), el('span', 'ops-fin-toggle', {}, mdi(open ? 'chevron-up' : 'chevron-down'))), extra,
    });
    toggleOnClick(e, h.key);
    openOnDblClick(e, h);
    return e;
  }

  const isOpen = () => { const s = host.closest?.('[data-section]'); return s ? s.hasAttribute('data-open') : true; };
  function badges(s) {
    const open = isOpen();
    const errs = [...s.rows.filter((r) => r.status === 'error'), ...s.history.filter((h) => h.state === 'error')];
    if (!seenHistory) { seenHistory = true; for (const h of s.history) knownErrors.add(h.key); }
    let fresh = false;
    for (const r of errs) if (!knownErrors.has(r.key)) { knownErrors.add(r.key); fresh = true; }
    if (open) flag.set(false); else if (fresh) flag.set(true);
    const ask = s.rows.some((r) => r.status === 'ask' && r.question);
    if (!p.badges) return;
    const icon = (name, cls, title) => { const n = mdi(name, `${cls} ops-head-ico`); n.title = title; return n; };
    p.badges.replaceChildren(
      ...(!open && flag.get() ? [icon('alert-circle', 'c-err', t('Fehler seit dem letzten Öffnen'))] : []),
      ...(ask ? [icon('alert', 'c-wait', t('Ein Auftrag wartet auf eine Eingabe'))] : []),
      el('span', `tab-badge${s.rows.length ? ' is-run' : ''}`, { text: String(s.rows.length), title: t('offene Aufträge') }));
  }

  function fitTitles() {
    for (const b of root.querySelectorAll('button:has(> .ops-btn-text)')) {
      const lab = b.querySelector(':scope > .ops-btn-text');
      const hint = b.dataset.hint ?? '';
      const full = lab.textContent;
      const clipped = lab.scrollWidth > lab.clientWidth;
      const title = clipped ? (hint ? `${full} – ${hint}` : full) : hint;
      if (title) { if (b.title !== title) b.title = title; } else b.removeAttribute('title');
    }
  }

  function render() {
    if (!alive) return;
    try { renderBody(); } finally { fitTitles(); }
  }

  function renderBody() {
    const s = p.ops.state(scope());
    const idle = !s.running && !s.rows.some((r) => r.status === 'error');
    if (wasIdle && !idle) tab = 'active';
    else if (!wasIdle && idle) tab = 'history';
    wasIdle = idle;
    badges(s);
    for (const b of tabs.querySelectorAll('.ops-tab')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      const isActive = b.dataset.tab === 'active';
      b.querySelector('.ops-tab-text').textContent = isActive ? t('Laufend') : t('Verlauf');
      const n = isActive ? s.rows.length : s.history.length;
      const badge = b.querySelector('.tab-badge');
      badge.textContent = n ? String(n) : '';
      badge.classList.toggle('is-run', isActive && n > 0);
    }
    list.setAttribute('aria-labelledby', `ops-tab-${tab}`);
    const rows = tab === 'active' ? s.rows : s.history;
    const actKey = `${uiLang()}|${tab}`;
    if (action._k !== actKey) {
      action._k = actKey;
      action.replaceChildren(mdi(tab === 'active' ? 'cancel' : 'eraser'), el('span', 'ops-btn-text', { text: tab === 'active' ? t('Alle abbrechen') : t('Liste leeren') }));
    }
    action.classList.toggle('is-cancel', tab === 'active');
    const onlyLocked = s.rows.some((r) => r.locked) && !s.rows.some((r) => !r.locked && r.status !== 'error');
    action.disabled = tab === 'active' ? !s.running || onlyLocked : !s.history.some((h) => !h.locked);
    const wantOk = tab === 'history';
    if (wantOk !== (okAction.parentNode === foot)) { if (wantOk) action.before(okAction); else okAction.remove(); }
    okAction.disabled = !s.history.some((h) => h.state === 'done' && !h.locked);
    okAction.querySelector('.ops-btn-text').textContent = t('Erfolgreiche entfernen');
    if (!rows.length) {
      list.replaceChildren(el('div', 'ops-empty', { text: tab === 'active' ? t('Keine laufende Operation.') : t('Noch keine Operation in dieser Sitzung.') }));
      return;
    }
    const old = new Map([...list.children].filter((n) => n._struct).map((n) => [n.dataset.key, n]));
    const nodes = rows.map((r) => {
      const struct = structOf(r);
      let n = old.get(r.key);
      if (!n || n._struct !== struct) { n = tab === 'active' ? jobCard(r) : historyCard(r); n._struct = struct; }
      else setValues(n, r);
      return n;
    });
    const cur = [...list.children];
    if (cur.length !== nodes.length || nodes.some((n, i) => n !== cur[i])) list.replaceChildren(...nodes);
  }

  const structOf = (r) => JSON.stringify([uiLang(), tab, r.key, r.start, r.end, r.waiting, r.queued, r.status, r.serialOffer, r.serialAll, r.state, r.hint, r.apduText, r.label, r.kindText, !!r.canOpen, !!r.locked, r.log?.length ?? 0,
    r.waiting ? r.text : null,
    r.connection ? [r.connection.kind, r.connection.ia, r.connection.name, r.connection.chosen] : null, r.usbHints, r.question ? [r.question.device, r.question.project, r.question.until] : null, openKeys.has(r.key)]);
  function setValues(n, r) {
    const pct = tab === 'active' ? pctOf(r) : (r.state === 'done' ? 100 : Math.round((r.fraction ?? 0) * 100));
    const text = r.text;
    const bar = n.querySelector('.ops-bar');
    if (bar.getAttribute('aria-valuenow') !== String(pct)) { bar.setAttribute('aria-valuenow', String(pct)); bar.firstElementChild.style.width = `${pct}%`; }
    const sub = n.querySelector('.ops-sub-text');
    if (sub.textContent !== (text ?? '')) { sub.textContent = text ?? ''; sub.title = text ?? ''; }
    const pc = n.querySelector('.ops-pct');
    if (pc && pc.textContent !== `${pct} %`) pc.textContent = `${pct} %`;
  }

  const tick = setInterval(() => {
    for (const n of list.querySelectorAll('.ops-time[data-start]:not([data-end])')) {
      const start = Number(n.dataset.start);
      n.textContent = durText(Date.now() - start);
      n.title = t('Start {time} · Dauer {dur}', { time: hhmmss(start), dur: durText(Date.now() - start) });
    }
    for (const n of list.querySelectorAll('.ops-answer-text[data-until]')) n.textContent = yesText(Number(n.dataset.until));
  }, 250);
  off = p.ops.subscribe(render);
  render();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitTitles()) : null;
  ro?.observe(root);

  return {
    update(next) { p = { ...p, ...next }; off?.(); off = p.ops.subscribe(render); render(); },
    destroy() {
      if (!alive) return;
      alive = false;
      menu.destroy();
      ac.abort();
      clearInterval(tick);
      ro?.disconnect();
      off?.();
      root.remove();
      p.badges?.replaceChildren();
    },
  };
}
