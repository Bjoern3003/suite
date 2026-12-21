import { el, t, createViewFrame, uiSelect, labelSelect, ask, createStatusNotify, createMasterSection, renderAboutSection, sectionHead as head, resetButton, renderLanguageSection } from './bridge/editor-ui.mjs';
import { errorText } from './labels.js';
import { couplingStatus } from './coupling-status.js';

const cardText = (c) => `${c.name} – ${c.address}/${c.prefix}`;

export function createSettingsView({ host, api, store, langOverride = null, onSettings = () => {}, area: startArea = 'general', notify: notifyIn = null }) {
  const ownNotify = notifyIn ? null : createStatusNotify({ statusEl: null, ask });
  const notify = notifyIn ?? ownNotify;
  let destroyed = false;
  let current = startArea;
  let settings = null;
  let net = null;
  let about = null;
  let coupling = null;
  let rt = null;
  let routingBusy = false;
  let loadError = null;
  let master = null;
  const ac = new AbortController();
  const content = el('div', 'settings-sections', {});

  const hint = (text, cls = '') => el('p', `settings-hint ${cls}`.trim(), { text });
  function field(id, label, control, hint, after = []) {
    const lab = el('label', 'project-setting-label', { for: id, text: label });
    labelSelect(lab, control.control);
    return el('div', 'project-setting', {}, lab, hint ? hint : null, control, ...after);
  }
  function select(id, options, value, onChange) {
    const sel = uiSelect('project-input project-select', { id }, options.map((o) => ({ value: o.value, label: o.label, ...(o.title ? { title: o.title } : {}), selected: value === o.value })), { search: false });
    sel.addEventListener('change', () => onChange(sel.value, sel), { signal: ac.signal });
    const box = el('div', 'project-select-box settings-field', {}, sel, el('span', 'project-select-chevron mdi mdi-chevron-down'));
    box.control = sel;
    return box;
  }

  async function save(patch, { restore }) {
    try {
      const r = await api.updateSettings(patch);
      if (destroyed) return null;
      settings = r.settings;
      onSettings(r.settings);
      return r;
    } catch (e) {
      if (destroyed) return null;
      restore();
      notify.setStatus(errorText(e), true);
      return null;
    }
  }

  function langCard() {
    const card = renderLanguageSection({ sectionHead: head, id: 'virtual-settings-lang', value: () => settings.lang,
      extraHints: langOverride ? [t('Die Adresse enthält ?lang={lang}; diese Angabe gilt vorrangig, solange die Seite so geöffnet ist.', { lang: langOverride })] : [],
      onChange: async (v, s) => {
        await save({ lang: v }, { restore: () => { s.value = settings.lang; } });
        card.reset.update();
      }, signal: ac.signal });
    return card;
  }

  function aboutCard() {
    return renderAboutSection({ config: { api: { about: () => Promise.resolve(about), update: api.update } } }, { sectionHead: head });
  }

  function masterCard() {
    master = createMasterSection({ api: api.master, sectionHead: head, errorText, showError: (text) => notify.setStatus(text, true), purpose: 'virtual' });
    return master.element;
  }

  function networkCard() {
    const sel = net.selected;
    const options = [{ value: '', label: net.auto ? t('Automatisch ({card})', { card: cardText(net.auto) }) : t('Automatisch (keine LAN-Karte gefunden: nur dieser Rechner)') }];
    for (const c of net.interfaces.filter((x) => x.usable)) options.push({ value: `${c.name}|${c.address}`, label: cardText(c), title: c.mac ?? '' });
    const missing = net.missing && sel ? `${sel.name}|${sel.address}` : null;
    if (missing) options.push({ value: missing, label: t('{name} – {address} (nicht verfügbar)', { name: sel.name || '–', address: sel.address }) });
    const start = net.start ?? null;
    const startCard = start ? net.interfaces.find((c) => c.address === net.current.host) ?? { name: '', address: net.current.host ?? '127.0.0.1', internal: true } : null;
    const startValue = startCard ? `${startCard.name}|${startCard.address}` : null;
    if (startCard && !options.some((o) => o.value === startValue)) options.push({ value: startValue, label: startCard.internal ? t('Nur dieser Rechner ({address})', { address: startCard.address }) : cardText(startCard) });
    const value = startValue ?? (!sel ? '' : missing ?? `${net.card.name}|${net.card.address}`);
    const stored = () => startValue ?? (!net.selected ? '' : net.missing ? `${net.selected.name}|${net.selected.address}` : `${net.card.name}|${net.card.address}`);
    const apply = async (v, s) => {
      const [name, ...rest] = v.split('|');
      const patch = { network: v ? { name, address: rest.join('|') } : null };
      const r = await save(patch, { restore: () => { s.value = stored(); } });
      if (!r) return;
      net = await api.network().catch(() => net);
      if (destroyed) return;
      show(current);
    };
    const control = select('virtual-settings-network', options, value, apply);
    const reset = resetButton('network-default', () => !net.selected, () => { control.control.value = ''; apply('', control.control); });
    const cur = net.current;
    const state = [];
    if (cur.host) state.push(hint(t('Die Schnittstellen liegen auf {address}.', { address: cur.advertise ?? cur.host })));
    if (cur.search?.joined) state.push(hint(t('Suchanfragen von Editor und ETS6 werden beantwortet.')));
    else if (cur.search?.reason === 'tests') state.push(hint(t('Suchanfragen werden nicht beantwortet (unter Tests tritt Virtual keiner Multicast-Gruppe bei).')));
    else if (cur.search?.reason === 'error') state.push(hint(t('Suchanfragen können nicht beantwortet werden: {reason}', { reason: cur.search.error?.code ?? cur.search.error?.message ?? '' }), 'is-error'));
    else state.push(hint(t('Suchanfragen werden nicht beantwortet (nur mit einer Netzwerkkarte des LAN).')));
    const startHint = start ? [hint(start.found
      ? t('Diese Karte wurde beim Start vorgegeben ({address}); eine Wahl hier gilt sofort, wird gespeichert und löst die Vorgabe ab.', { address: start.interface })
      : t('Die beim Start vorgegebene Netzwerkkarte {address} gibt es auf diesem Rechner nicht; Virtual läuft nur auf 127.0.0.1 und nimmt keine andere Karte. Eine Wahl hier gilt sofort und löst die Vorgabe ab.', { address: start.interface }), start.found ? '' : 'is-error')] : [];
    return el('section', 'settings-section', { 'data-section': 'network' },
      head('ethernet', t('Netzwerkkarte'), reset),
      field('virtual-settings-network', t('Netzwerkkarte für die Schnittstellen'), control,
        hint(t('Auf dieser Karte bietet Virtual seine Schnittstellen an und beantwortet Suchanfragen von Editor und ETS6. „Automatisch“ nimmt die erste geeignete LAN-Karte (nicht Loopback, nicht virtuell). Die Wahl bleibt gespeichert; ein Wechsel gilt sofort, offene Tunnel werden dabei getrennt.')),
        [
          ...(net.missing ? [hint(t('Die gewählte Karte {name} ({address}) gibt es auf diesem Rechner nicht; Virtual wählt die Karte automatisch, die Wahl bleibt gespeichert.', { name: sel.name || '–', address: sel.address }), 'is-error')] : []),
          ...(net.canRebind ? [] : [hint(t('Die Anlage läuft ohne KNXnet/IP-Schnittstellen; die Wahl wird gespeichert und gilt beim nächsten Start.'))]),
          ...startHint,
          ...state,
        ]));
  }

  const routingOn = () => (typeof coupling?.bridge === 'boolean' ? coupling.bridge : settings?.routing === true);
  function routingCard() {
    const box = el('input', 'form-check', { type: 'checkbox', id: 'virtual-settings-routing' });
    box.checked = routingOn();
    const reset = resetButton('routing-default', () => (!routingOn() && settings?.routing !== true) || routingBusy, () => { if (routingBusy) return; box.checked = false; box.dispatchEvent(new Event('change')); });
    const stateEl = el('div', 'routing-state', {});
    rt = { box, reset, stateEl };
    box.addEventListener('change', async () => {
      const want = box.checked;
      const hadFocus = document.activeElement === box;
      routingBusy = true;
      box.disabled = true;
      reset.update();
      const r = await save({ routing: want }, { restore: () => {} });
      if (destroyed) return;
      if (r) {
        const c = r.coupling ?? await api.coupling().catch(() => null);
        if (destroyed) return;
        if (c) coupling = c;
        else if (coupling) coupling = { ...coupling, bridge: want };
      }
      routingBusy = false;
      syncRouting();
      if (hadFocus && rt?.box.isConnected) rt.box.focus();
    }, { signal: ac.signal });
    syncRouting();
    return el('section', 'settings-section', { 'data-section': 'routing' },
      head('lan-connect', t('KNXnet/IP-Routing'), reset),
      el('div', 'project-setting', {},
        hint(t('Eingeschaltet gehen Telegramme in beide Richtungen zwischen Virtual und dem echten KNX-Bus. Suche und Tunnelling funktionieren auch ohne.')),
        el('label', 'settings-check', { for: 'virtual-settings-routing' }, box, el('span', '', { text: t('Mit dem echten KNX-Bus verbinden') })),
        stateEl));
  }
  function syncRouting() {
    if (!rt) return;
    if (!routingBusy) rt.box.checked = routingOn();
    rt.box.disabled = routingBusy;
    rt.reset.update();
    const link = routingOn() || coupling?.reason === 'option' ? couplingStatus(coupling) : null;
    rt.stateEl.replaceChildren(...(link ? [hint(`${link.label}: ${link.tip}`)] : []));
  }

  const areas = () => [
    { id: 'general', icon: 'cog-outline', title: t('Allgemein'), build: () => [langCard(), aboutCard(), ...(api.master ? [masterCard()] : [])] },
    { id: 'network', icon: 'ethernet', title: t('Netzwerk'), build: () => [networkCard(), routingCard()] },
  ];

  const frame = createViewFrame({
    icon: 'cog-outline', title: t('Einstellungen'), items: areas(), selected: current, cls: 'settings-frame virtual-settings',
    onSelect: (id) => { show(id); },
  });
  frame.main.append(el('div', 'settings-page', {}, content));
  const status = el('p', 'settings-hint', { text: t('Einstellungen werden geladen …') });
  content.append(status);
  host.append(frame.element);

  function show(id) {
    master?.destroy();
    master = null;
    rt = null;
    current = id;
    frame.select(id);
    if (loadError) { content.replaceChildren(); notify.setStatus(errorText(loadError), true); return; }
    if (!settings || !net || !coupling) { content.replaceChildren(status); return; }
    content.dataset.area = id;
    content.replaceChildren(...areas().find((a) => a.id === id).build());
  }

  async function load() {
    try {
      const [s, n, c, a] = await Promise.all([api.settings(), api.network(), api.coupling(), Promise.resolve().then(() => api.about?.()).catch(() => null)]);
      if (destroyed) return;
      about = a ?? null;
      settings = s.settings;
      net = n;
      coupling = c;
      loadError = null;
    } catch (e) { if (!destroyed) loadError = e; }
    if (!destroyed) show(current);
  }
  const off = store.on((ev) => {
    if (ev.kind === 'settings' && !destroyed) {
      const prev = settings;
      settings = ev.settings;
      const { routing: a, ...restNew } = settings ?? {};
      const { routing: b, ...restOld } = prev ?? {};
      if (prev && JSON.stringify(restNew) === JSON.stringify(restOld)) syncRouting(); else show(current);
    }
    if ((ev.kind === 'coupling' || ev.kind === 'enabled') && !destroyed) api.coupling().then((c) => { if (!destroyed) { coupling = c; syncRouting(); } }, () => {});
  });
  load();

  return {
    element: frame.element,
    area: () => current,
    show() { load(); },
    hide() {},
    destroy() {
      destroyed = true;
      master?.destroy();
      ownNotify?.destroy();
      off();
      ac.abort();
      frame.destroy();
      frame.element.remove();
    },
  };
}
