import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { SECURE_BADGE_CLS } from '../../shared/ui/secure-shield.js';
import { usbDetails } from '../../shared/ui/usb-info.js';
import { createToolMenu } from '../../shared/ui/tool-menu.js';
import { connectionOptions, withDeviceNames, secureRow, isCloud, isUsb, linkIcons, offIcon, plainKey, keyText, usbRow, addressGear, LIVE_POLL_MS, createLivePoll } from '../../shared/ui/connection-select.js';

const AUTOMATIC = '__auto';
const AUTOMATIC_ICON = 'auto-fix';
const MANAGE = '__manage';
const TIPS = {
  monitor: {
    autoUnreach: N_('Schnittstelle dieses Monitors: Automatisch ({name}) – zurzeit nicht erreichbar. Sie bleibt; erst nach längerer Zeit ohne Antwort nimmt die Automatik eine andere.'),
    auto: N_('Schnittstelle dieses Monitors: Automatisch ({name})'),
    autoIdle: N_('Schnittstelle dieses Monitors: Automatisch – wird beim Start gewählt'),
    unreach: N_('Schnittstelle dieses Monitors: {name} – zurzeit nicht erreichbar. Die Wahl bleibt; erst nach längerer Zeit ohne Antwort gilt Automatisch.'),
    fallback: N_('Schnittstelle dieses Monitors: {name} – nicht verfügbar, es gilt Automatisch ({active})'),
    fallbackNone: N_('Schnittstelle dieses Monitors: {name} – nicht verfügbar, und Automatisch findet keine Verbindung'),
    usbMissing: N_('Schnittstelle dieses Monitors: {name} – nicht angesteckt. Die Wahl bleibt, es wird keine andere Verbindung genommen.'),
    chosen: N_('Schnittstelle dieses Monitors: {name}'),
  },
  tool: {
    autoUnreach: N_('Schnittstelle dieses Bereichs: Automatisch ({name}) – zurzeit nicht erreichbar. Sie bleibt; erst nach längerer Zeit ohne Antwort nimmt die Automatik eine andere.'),
    auto: N_('Schnittstelle dieses Bereichs: Automatisch ({name})'),
    autoIdle: N_('Schnittstelle dieses Bereichs: Automatisch – wird beim Start gewählt'),
    unreach: N_('Schnittstelle dieses Bereichs: {name} – zurzeit nicht erreichbar. Die Wahl bleibt; erst nach längerer Zeit ohne Antwort gilt Automatisch.'),
    fallback: N_('Schnittstelle dieses Bereichs: {name} – nicht verfügbar, es gilt Automatisch ({active})'),
    fallbackNone: N_('Schnittstelle dieses Bereichs: {name} – nicht verfügbar, und Automatisch findet keine Verbindung'),
    usbMissing: N_('Schnittstelle dieses Bereichs: {name} – nicht angesteckt. Die Wahl bleibt, es wird keine andere Verbindung genommen.'),
    chosen: N_('Schnittstelle dieses Bereichs: {name}'),
  },
};

export function createMonitorConnectionSelect(host, { mode = 'group', id = mode, getState, setConnection, onManage = null, onError = null, pollMs = 3000, livePollMs = LIVE_POLL_MS, shown = () => true, usbContext = null, onAddress = null } = {}) {
  let alive = true;
  let rounds = 0;
  let picking = 0;
  let locked = false;
  let state = { chosen: null, active: null, bound: null, auto: false, unreachable: false, options: [], links: {}, busmonitorKey: null };
  const names = new Map();
  const deviceNames = new Map();
  let ownPick = null;
  const bus = mode === 'busmon';
  const tips = TIPS[mode === 'linescan' || mode === 'progmode' || mode === 'device' ? 'tool' : 'monitor'];
  const menu = createToolMenu();
  const icon = el('span', 'mdi conn-ic', { 'aria-hidden': 'true' });
  const label = el('span', 'ui-sel-text');
  const button = el('div', 'ui-sel tool-select conn-sel monitor-conn-sel', { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': t('Schnittstelle') },
    el('span', 'ui-sel-body', {}, icon, label));
  button.dataset.mode = mode;
  if (id !== mode) button.dataset.instance = id;
  host.replaceChildren(button);

  const optOf = (key) => withDeviceNames(state.options, deviceNames, ownPick).find((o) => o.key === key) ?? names.get(key) ?? null;
  const nameOf = (key) => (key ? optOf(key)?.label ?? keyText(key) : '');
  const fullOf = (key) => (key ? optOf(key)?.full ?? keyText(key) : '');
  const isRouting = (o) => String(o.key).startsWith('routing:');

  function entries() {
    const list = withDeviceNames(state.options, deviceNames, ownPick);
    const a = state.chosen;
    if (a && !list.some((o) => o.key === a)) {
      const text = t('{name} (nicht verfügbar)', { name: names.get(a)?.label ?? keyText(a) });
      list.push({ id: `own:${a}`, key: a, label: text, name: text, icon: offIcon(a), own: true, ...(isCloud(a) && { secure: 'tunnel' }) });
    }
    return list;
  }
  const selectedId = () => (state.chosen === null ? AUTOMATIC : (entries().find((o) => o.key === state.chosen)?.id ?? null));
  function menuItems() {
    const list = entries();
    const inBusmon = (o) => !bus && !!state.busmonitorKey && o.key === state.busmonitorKey && !isRouting(o);
    const context = usbContext?.() ?? null;
    const row = (o) => usbRow(secureRow(inBusmon(o) ? { kind: o.id, label: t('{name} (Busmonitor)', { name: o.label }), icon: o.icon, title: t('Die Schnittstelle ist im Busmonitor-Modus.') }
      : bus && o.router ? { kind: o.id, label: t('{name} (Router – kein Busmonitor)', { name: o.label }), icon: o.icon, disabled: true, title: t('Ein Router unterstützt keinen Busmonitor.') }
        : { kind: o.id, label: o.label, icon: o.icon }, o), o, context);
    const found = list.filter((o) => !o.own);
    const own = list.filter((o) => o.own);
    const first = { kind: AUTOMATIC, label: t('Automatisch'), icon: AUTOMATIC_ICON };
    const manage = onManage ? [{ separator: true }, { kind: MANAGE, label: t('Verbindungen verwalten …'), icon: 'cog-outline' }] : [];
    return [first, { separator: true }, ...found.map((o) => ({ ...row(o), ...addressGear(o, onAddress, () => { refresh(); }) })), ...(found.length && own.length ? [{ separator: true }] : []), ...own.map(row), ...manage];
  }

  function apply() {
    const automatic = state.chosen === null;
    const shownName = automatic ? '' : (entries().find((o) => o.key === state.chosen)?.label ?? plainKey(state.chosen));
    const cur = automatic ? state.bound : isUsb(state.chosen) || isUsb(state.active) ? state.chosen : state.active;
    const ls = cur ? state.links[cur] : null;
    const st = !cur ? null : ls === 'busy' ? 'busy' : ls === 'open' ? 'on' : ls === 'error' || state.unreachable ? 'err' : 'idle';
    const [on, busy, off] = linkIcons(cur);
    icon.className = `mdi mdi-${st === 'err' ? off : st === 'busy' ? busy : st ? on : AUTOMATIC_ICON} conn-ic${isCloud(cur) ? ` ${SECURE_BADGE_CLS}` : ''}`;
    button.classList.remove('st-on', 'st-busy', 'st-idle', 'st-err');
    if (st) button.classList.add(`st-${st}`);
    const unreach = !automatic && state.unreachable;
    label.textContent = automatic ? (cur ? t('Automatisch ({name})', { name: nameOf(cur) }) : t('Automatisch')) : unreach ? nameOf(state.chosen) : shownName;
    button.classList.toggle('is-unreachable', state.unreachable && (!automatic || !!cur));
    button.classList.toggle('is-none', automatic && !cur);
    button.classList.toggle('is-auto', !automatic && state.auto);
    const effective = cur ? fullOf(cur) : '';
    const plainName = automatic ? '' : (state.options.find((o) => o.key === state.chosen)?.full ?? plainKey(state.chosen));
    const stText = { on: t('verbunden'), busy: t('verbunden – in Benutzung'), idle: t('nicht verbunden'), err: t('gestört') }[st];
    const base = automatic && effective && state.unreachable ? t(tips.autoUnreach, { name: effective })
      : automatic ? (effective ? t(tips.auto, { name: effective }) : t(tips.autoIdle))
      : unreach && isCloud(state.chosen) ? t('Gewählte Verbindung über die KNX Cloud: {name} – das Gerät steht nicht mehr im Projekt. Bitte eine andere Verbindung wählen.', { name: fullOf(state.chosen) })
      : unreach && isUsb(state.chosen) ? t(tips.usbMissing, { name: fullOf(state.chosen) })
      : unreach ? t(tips.unreach, { name: fullOf(state.chosen) })
      : state.auto ? (effective
        ? t(tips.fallback, { name: plainName, active: effective })
        : t(tips.fallbackNone, { name: plainName }))
        : t(tips.chosen, { name: (entries().find((o) => o.key === state.chosen)?.full ?? shownName) });
    const usb = isUsb(cur) ? usbDetails(optOf(cur)?.usb, usbContext?.() ?? null, { live: st === 'on' || st === 'busy' }) : '';
    const info = [stText && !(unreach && isUsb(state.chosen)) ? `${base} – ${stText}` : base, usb].filter(Boolean).join('\n');
    button.title = locked ? `${t('Zum Ändern den Monitor anhalten')}
${info}` : info;
    button.classList.toggle('is-disabled', locked);
    if (locked) { button.setAttribute('aria-disabled', 'true'); button.removeAttribute('tabindex'); } else { button.removeAttribute('aria-disabled'); button.tabIndex = 0; }
  }

  async function refresh() {
    if (!alive || !shown()) return;
    const round = ++rounds;
    try {
      const s = await getState();
      if (round !== rounds || picking) return;
      const m = s?.monitors?.[id];
      if (!alive || !m) return;
      const options = connectionOptions(s?.result, { multicast: s?.multicast, cloud: m.cloud, usb: s?.usb });
      for (const o of options) { if (!o.own || !names.has(o.key)) names.set(o.key, o); if (!o.own) deviceNames.set(o.key, o.name); }
      state = { chosen: m.chosen ?? null, active: m.active ?? null, bound: m.bound ?? null, auto: !!m.auto, unreachable: !!m.unreachable, options, links: s?.links ?? {}, busmonitorKey: s?.busmonitorKey ?? null };
      apply();
      liveMenu();
    } catch { }
  }
  let shownItems = '';
  function liveMenu() {
    if (!menu.isOpen(button)) return;
    const items = menuItems();
    const sig = JSON.stringify(items);
    if (sig === shownItems) return;
    shownItems = sig;
    menu.update({ items, selected: selectedId() });
  }
  const poll = createLivePoll(refresh, () => (menu.isOpen(button) ? livePollMs : pollMs));

  async function pick(id) {
    if (id === MANAGE) { onManage?.(); return; }
    const key = id === AUTOMATIC ? null : id.replace(/^own:/, '');
    const before = state;
    ownPick = id.startsWith('own:') ? key : null;
    state = { ...state, chosen: key, auto: false, unreachable: false };
    apply();
    picking++;
    try { await setConnection(key); } catch (e) {
      if (alive) { state = before; apply(); }
      onError?.(t('Die Verbindung konnte nicht gewählt werden: {error}', { error: e instanceof TypeError || !e?.message ? t('Server nicht erreichbar.') : e.message }));
    } finally { picking--; }
    await refresh();
  }

  function openMenu(focus) {
    if (!alive || locked) return;
    if (menu.isOpen(button)) { menu.close(); return; }
    const items = menuItems();
    shownItems = JSON.stringify(items);
    menu.open({
      items, anchor: button, owner: button, selected: selectedId(),
      check: true, cls: 'tool-menu-split connection-menu', minWidth: button.getBoundingClientRect().width, focus, onPick: pick,
    });
    poll.now();
  }
  button.addEventListener('click', (e) => openMenu(e.detail === 0));
  button.addEventListener('keydown', (e) => {
    if (!locked && ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'].includes(e.key)) { e.preventDefault(); if (!menu.isOpen(button)) openMenu(true); }
  });
  apply();
  poll.start();

  return {
    button, menu, refresh, nameOf: (key) => optOf(key)?.name ?? null,
    setLocked(on) { if (!alive || locked === !!on) return; locked = !!on; if (locked) menu.close(); apply(); },
    isLocked: () => locked,
    destroy() {
      if (!alive) return;
      alive = false;
      poll.stop();
      menu.destroy();
      host.replaceChildren();
    },
  };
}
