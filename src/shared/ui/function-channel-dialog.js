import { el, NO_AUTOFILL, onDoubleClick } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { uiSelect } from './ui-select.js';
import { deviceIconEl } from './device-icon.js';
import { proposeLinks, sizeFits } from '../core/function-channels.js';
import { dptSizeBits } from '../core/dpt-spec.js';
import { createSearchBox } from './search-box.js';
import { guardDialogEsc } from './dialog-search.js';
import { N_ } from '../core/i18n.js';
import { compileQuery } from '../core/search-query.js';

const CHANNEL_FIELDS = [
  { key: 'pa', kind: 'pa', label: N_('Physikalische Adresse') },
  { key: 'name', kind: 'text', label: N_('Name') },
];
const devGet = (dev, k) => (k === 'pa' ? dev.address || undefined : (dev.name ?? dev.label) || undefined);
const gaBits = (g) => dptSizeBits(String(g.dpt ?? '').trim().split(/\s+/)[0]);
const chanGet = (c, k) => (k === 'name' ? String(c.title ?? '') || undefined : undefined);

export function createFunctionChannelDialog(host, initial = {}) {
  let props = { subject: null, devices: [], loadChannels: async () => [], gas: [], linked: () => ({}), connected: new Set(), onClose: null, ...initial };
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let query = compileQuery('', CHANNEL_FIELDS, { named: false });
  let chosen = null;
  let mapping = [];
  const open = new Set();
  const loaded = new Map();

  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Mit Kanal verbinden'), icon: 'link-variant', className: 'link-dialog fn-channel-dialog', enterSubmits: false, escape: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const head = el('div', 'link-dialog-head');
  const searchInput = el('input', '', { type: 'text', placeholder: t('Suchen'), 'aria-label': t('Suchen'), spellcheck: 'false', ...NO_AUTOFILL });
  const search = el('div', 'search-box link-dialog-search', {}, searchInput);
  const list = el('div', 'link-dialog-list');
  const label = el('div', 'link-dialog-label', { text: t('Verknüpfungsvorschlag') });
  const intro = el('div', 'fn-channel-intro');
  const map = el('div', 'fn-channel-map');
  const error = el('div', 'link-dialog-error', { role: 'alert' });
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Verbinden') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.body.append(el('div', 'link-dialog-main', {}, head, search, list, label, intro, map, error));
  frame.setButtons([ok, cancel]);

  const done = (v) => {
    if (closed) return;
    closed = true;
    searchBox.destroy();
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };
  const channelsOf = (devId) => (Array.isArray(loaded.get(devId)) ? loaded.get(devId) : null);
  const chosenChannel = () => (chosen ? channelsOf(chosen.device)?.find((c) => c.channel === chosen.channel) ?? null : null);
  const connectedKey = (device, channel) => `${device}:${channel}`;

  function renderHead() {
    const sj = props.subject;
    head.replaceChildren(el('div', 'link-dialog-obj', {}, el('span', `mdi mdi-${sj?.icon ?? 'circle-small'} ${sj?.iconCls ?? ''}`.trim()), el('span', '', { text: sj?.label ?? '' })));
  }

  async function toggle(dev) {
    if (open.has(dev.id)) { open.delete(dev.id); renderList(); return; }
    open.add(dev.id);
    if (!loaded.has(dev.id)) {
      loaded.set(dev.id, 'loading');
      renderList();
      try { loaded.set(dev.id, await props.loadChannels(dev.id)); } catch { loaded.set(dev.id, 'error'); }
      if (closed) return;
    }
    renderList();
  }

  function renderList() {
    const body = el('tbody');
    let rows = 0;
    for (const dev of props.devices) {
      const chans = channelsOf(dev.id);
      const matchDev = query.empty || query.match((k) => devGet(dev, k));
      const shown = chans ? chans.filter((c) => matchDev || query.match((k) => chanGet(c, k))) : [];
      if (!matchDev && !shown.length) continue;
      const isOpen = open.has(dev.id) || (!query.empty && shown.length > 0);
      const tr = el('tr', 'fn-channel-device', { 'data-dev': dev.id },
        el('td', '', {}, el('span', `mdi mdi-chevron-${isOpen ? 'down' : 'right'}`)),
        el('td', '', {}, deviceIconEl(), el('span', '', { text: ` ${dev.label}` })));
      tr.addEventListener('click', () => { toggle(dev); });
      body.append(tr);
      rows++;
      if (!isOpen) continue;
      const state = loaded.get(dev.id);
      if (state === 'loading') body.append(el('tr', 'fn-channel-note', {}, el('td'), el('td', '', { text: t('Kanäle werden geladen …') })));
      else if (state === 'error') body.append(el('tr', 'fn-channel-note', {}, el('td'), el('td', '', { text: t('Kanäle nicht lesbar.') })));
      else if (!chans?.length) body.append(el('tr', 'fn-channel-note', {}, el('td'), el('td', '', { text: t('Keine Kanäle.') })));
      for (const c of shown) {
        const taken = props.connected.has(connectedKey(dev.id, c.channel));
        const sel = chosen?.device === dev.id && chosen.channel === c.channel;
        const cr = el('tr', `fn-channel-row${sel ? ' selected' : ''}${taken ? ' is-taken' : ''}`, { 'data-dev': dev.id, 'data-channel': c.channel, title: taken ? t('Die Funktion ist mit diesem Kanal schon verbunden.') : false },
          el('td'), el('td', 'fn-channel-name', {}, el('span', 'mdi mdi-view-column-outline'), el('span', '', { text: ` ${c.title || c.channel}` })));
        if (!taken) {
          cr.addEventListener('click', () => choose(dev.id, c.channel));
          onDoubleClick(cr, () => { choose(dev.id, c.channel); submit(); });
        }
        body.append(cr);
        rows++;
      }
    }
    list.replaceChildren(el('table', '', {}, body), ...(rows ? [] : [el('div', 'link-dialog-empty', { text: t('Keine Geräte mit Kanälen im Projekt.') })]));
  }

  function choose(device, channel) {
    chosen = chosen?.device === device && chosen.channel === channel ? null : { device, channel };
    const c = chosenChannel();
    if (c) {
      const have = props.linked(device) ?? {};
      const linked = new Map();
      for (const [com, gas] of Object.entries(have)) for (const g of gas ?? []) (linked.get(g) ?? linked.set(g, new Set()).get(g)).add(com);
      mapping = proposeLinks(props.gas.map((g) => ({ ga: g.ga, dpt: g.dpt, bits: gaBits(g) })), c.coms.map((x) => ({ com: x.com, dpt: x.dpt, bits: x.bits })), linked);
    } else mapping = [];
    renderList();
    renderMap();
  }

  function renderMap() {
    const c = chosenChannel();
    ok.disabled = !c;
    label.hidden = intro.hidden = map.hidden = !c;
    if (!c) { map.replaceChildren(); intro.textContent = ''; return; }
    if (!props.gas.length) {
      intro.textContent = t('Die Funktion hat keine Gruppenadressen – nur der Kanal wird verbunden.');
      map.replaceChildren();
      return;
    }
    intro.textContent = t('Vorgeschlagen wird, wie die Gruppenadressen der Funktion mit den Kommunikationsobjekten des Kanals verknüpft werden. Der Vorschlag lässt sich anpassen.');
    const body = el('tbody');
    for (const g of props.gas) {
      const cur = mapping.find((m) => m.ga === g.ga)?.com ?? '';
      const select = uiSelect('fn-channel-select', { 'aria-label': g.text, 'data-ga': g.ga },
        [{ value: '', label: t('(nicht verknüpfen)') }, ...c.coms.map((x) => ({ value: x.com, label: x.label, disabled: !sizeFits({ bits: gaBits(g) }, x) }))]);
      select.value = cur;
      select.addEventListener('change', () => { mapping = mapping.map((m) => (m.ga === g.ga ? { ga: g.ga, com: select.value || null } : m)); });
      body.append(el('tr', '', {}, el('td', 'fn-channel-ga', {}, el('span', 'mdi mdi-view-grid-outline is-ga'), el('span', '', { text: ` ${g.text}` })), el('td', '', {}, select)));
    }
    map.replaceChildren(el('table', '', {}, body));
  }

  function submit() {
    const c = chosenChannel();
    if (!c || !chosen) return;
    done({ device: chosen.device, channel: chosen.channel, title: c.title ?? '', links: mapping.filter((m) => m.com) });
  }

  const searchBox = createSearchBox(search, { history: false, fields: CHANNEL_FIELDS, builder: false, named: false,
    onChange: (v, q) => { query = q ?? compileQuery(v, CHANNEL_FIELDS, { named: false }); renderList(); } });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  guardDialogEsc(dlg, search, () => done(null));

  renderHead();
  renderList();
  renderMap();
  frame.open(host);
  searchInput.focus();

  return { result, element: dlg, destroy() { done(null); } };
}

export const openFunctionChannelDialog = (props) => createFunctionChannelDialog(document.body, props).result;
