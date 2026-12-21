import { el, NO_AUTOFILL, onDoubleClick } from './dom.js';
import { createDialog } from './dialog.js';
import { createDialogFrame } from './dialog-frame.js';
import { columnState, wireColumns } from './column-table.js';
import { t, tn } from './i18n.js';
import { numberSpinner, parseNumber } from './number-spinner.js';
import { deviceIconEl } from './device-icon.js';
import { createGaInput } from './ga-input.js';
import { countKey } from './keys.js';
import { createSearchBox } from './search-box.js';
import { setTip, refreshTip } from './tooltip.js';
import { gaTipContent } from './ga-tip.js';
import { guardDialogEsc } from './dialog-search.js';
import { glideCenter, stopGlide } from './smooth-scroll.js';
import { fillName, hasParam, planSeries } from './link-series.js';
import { N_ } from '../core/i18n.js';
import { fitMiddle } from '../core/text-fit.js';
import { compileQuery } from '../core/search-query.js';
import { viewStorage } from '../platform/view-storage.js';

const LINK_FIELDS = [
  { key: 'ga', aliases: ['adresse', 'address', 'gruppenadresse', 'group'], kind: 'ga', label: N_('Gruppenadresse'), desc: N_('Gruppenadresse (4/1/2; 4/ = Hauptgruppe, 4/1/ = Mittelgruppe)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name der Gruppenadresse') },
  { key: 'beschreibung', aliases: ['desc', 'description'], kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung der Gruppenadresse') },
];
const linkGet = (g, k) => {
  switch (k) {
    case 'ga': return g.address || undefined;
    case 'name': return g.name || undefined;
    case 'beschreibung': return g.description || undefined;
    default: return undefined;
  }
};
const COLS_KEY = 'openknx.cols.linkDialog';
export const linkNameSource = () => (viewStorage().getItem(NAME_SOURCE_KEY) === 'name' ? 'name' : 'fn');
const NAME_SOURCE_KEY = 'openknx.linkDialog.nameSource';
const NARROW_W = 23;
const KO_W = 40;
const LINK_COLUMNS = [
  { key: 'icon', title: '', pinned: true, width: NARROW_W },
  { key: 'secure', title: N_('Sicherheit'), headIcon: 'shield-lock', fixedWidth: true, width: NARROW_W },
  { key: 'address', title: N_('Adresse') },
  { key: 'ko', title: N_('KO'), fixedWidth: true, width: KO_W },
  { key: 'name', title: N_('Name') },
  { key: 'count', title: N_('Anzahl') },
  { key: 'description', title: N_('Beschreibung'), hidden: true },
];
const T_MIXED_DPT = N_('Datenpunktsubtypen');
const T_LINK_GA = N_('Mit Gruppenadresse verbinden');
const styleOf = (p) => p.gaStyle ?? (p.twoLevel ? 'TwoLevel' : 'ThreeLevel');

export function linkMessage({ kind = 'question', title = '', sub = '', text = '' } = {}) {
  const content = [
    ...(sub ? [el('p', 'link-msg-sub', { text: sub })] : []),
    el('hr', 'link-msg-rule'),
    el('p', 'link-msg-text', { text }),
  ];
  const buttons = kind === 'error'
    ? [{ label: t('OK'), value: false, primary: true }]
    : [{ label: t('OK'), value: true, primary: true }, { label: t('Abbrechen'), value: false }];
  const dlg = createDialog(document.body, { text: '', content, title, kind: kind === 'error' ? 'error' : 'question', buttons });
  dlg.element.classList.add('link-msg', `is-${kind}`);
  return dlg.result;
}

export async function linkAsking(call) {
  let adoptDpt = false;
  let mixedDpt = false;
  for (;;) {
    try { await call(adoptDpt, mixedDpt); return { ok: true }; } catch (e) {
      const rueckfrage = (title) => linkMessage({ kind: 'question', title: t(title), sub: (e.data?.gaTexts ?? []).join(', '), text: e.message });
      if (!mixedDpt && e.status === 409 && e.data?.code === 'divergentMainType') {
        if (await rueckfrage(T_MIXED_DPT)) { mixedDpt = true; continue; }
        return { ok: false, cancelled: true };
      }
      if (!adoptDpt && e.status === 409 && e.data?.code === 'divergentSize') {
        if (await rueckfrage(T_LINK_GA)) { adoptDpt = true; continue; }
        return { ok: false, cancelled: true };
      }
      return { ok: false, error: e };
    }
  }
}

export async function dptChangeAsking(call) {
  try { await call(false); return { ok: true }; } catch (e) {
    if (!(e.status === 409 && e.data?.code === 'divergentMainType')) throw e;
    if (!await linkMessage({ kind: 'question', title: t(T_MIXED_DPT), sub: (e.data?.gaTexts ?? []).join(', '), text: e.message })) return { ok: false, cancelled: true };
  }
  await call(true);
  return { ok: true };
}

export async function dptChangeAskingMany(ids, call, undo) {
  const done = [];
  const pending = [];
  const texts = [];
  let text = '';
  for (const id of ids) {
    try { await call(id, false); done.push(id); } catch (e) {
      if (!(e.status === 409 && e.data?.code === 'divergentMainType')) throw e;
      pending.push(id);
      texts.push(...(e.data?.gaTexts ?? []));
      text ||= e.message;
    }
  }
  if (!pending.length) return { ok: true };
  if (!await linkMessage({ kind: 'question', title: t(T_MIXED_DPT), sub: texts.join(', '), text })) {
    for (const id of done) await undo(id);
    return { ok: false, cancelled: true };
  }
  for (const id of pending) await call(id, true);
  return { ok: true };
}

export function mediumRefusal(e) {
  if (e?.data?.code !== 'mediumMismatch') return null;
  return linkMessage({ kind: 'error', title: t('Validierung fehlgeschlagen'), sub: [e.data.manufacturer, e.data.name].filter(Boolean).join(' > '), text: e.message });
}

export function nextFreeAddress(layout, from, gas = [], refused = []) {
  const style = layout?.style ?? 'ThreeLevel';
  const sub = (layout?.max ?? (style === 'Free' ? 65535 : style === 'TwoLevel' ? 2047 : 255)) + 1;
  const sizes = style === 'Free' ? [sub] : style === 'TwoLevel' ? [32, sub] : [32, 8, sub];
  const total = sizes.reduce((a, b) => a * b, 1);
  const parse = (a) => { const p = String(a ?? '').trim().split('/'); return p.every((x) => /^\d{1,5}$/.test(x)) ? p.map(Number) : null; };
  const toIdx = (k) => (k && k.length === sizes.length && k.every((v, i) => v < sizes[i]) ? k.reduce((n, v, i) => n * sizes[i] + v, 0) : null);
  const fmt = (n) => { const out = []; for (let i = sizes.length - 1; i >= 0; i--) { out.unshift(n % sizes[i]); n = Math.floor(n / sizes[i]); } return out; };
  const used = new Set([...gas, ...refused].map((g) => toIdx(parse(g.address))).filter((n) => n !== null));
  const mains = layout?.mains ?? [];
  const taken = (n) => {
    if (used.has(n)) return true;
    const k = fmt(n);
    if (style === 'Free') {
      const rs = layout?.ranges ?? [];
      return !!layout?.used?.has(k[0]) || (rs.length > 0 && !rs.some((r) => k[0] >= r.start && k[0] <= r.end));
    }
    const m = mains.find((x) => x.address === k[0]);
    if (style === 'TwoLevel') return !!m?.used?.has(k[1]);
    return !!m?.middles?.find((x) => x.address === k[1])?.used?.has(k[2]);
  };
  const start = toIdx(parse(from)) ?? 0;
  for (let i = 1; i < total; i++) {
    const n = (start + i) % total;
    if (n !== 0 && !taken(n)) return fmt(n).join('/');
  }
  return null;
}

export function createLinkDialog(host, initial = {}) {
  let props = { device: '', coms: [], gas: [], target: null, placeholder: '', onClose: null, ...initial };
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let chosen = null;
  let text = '';
  let query = compileQuery('', LINK_FIELDS, { gaStyle: styleOf(props) });

  const many = () => !props.subject && (props.coms?.length ?? 0) > 1;
  const titleOf = () => (many() ? t('Mit Gruppenadressen verbinden') : t('Mit Gruppenadresse verbinden'));
  const frame = createDialogFrame({ kind: 'info', size: 'l', title: titleOf(), icon: 'link-variant', className: 'link-dialog', enterSubmits: false, escape: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const head = el('div', 'link-dialog-head');
  let headFit = null;
  const searchInput = el('input', '', { type: 'text', placeholder: t('Suchen'), 'aria-label': t('Suchen'), spellcheck: 'false', ...NO_AUTOFILL });
  const search = el('div', 'search-box link-dialog-search', {}, searchInput);
  const list = el('div', 'link-dialog-list');
  const pathEl = el('div', 'link-dialog-path');
  const prefixEl = el('span', 'link-dialog-prefix');
  const addrSpin = numberSpinner({ commitDelay: 0, min: 0, ariaLabel: t('Adresse'), attrs: NO_AUTOFILL });
  const addr = addrSpin.input;
  const name = el('input', 'link-dialog-name', { type: 'text', 'aria-label': t('Name'), title: t('%s wird durch Name bzw. Objektfunktion des Kommunikationsobjekts ersetzt, %% ergibt ein %.'), ...NO_AUTOFILL });
  const error = el('div', 'link-dialog-error', { role: 'alert' });
  const ok = el('button', 'msg-btn is-primary', { type: 'button' });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  const addrIcon = el('span', 'mdi mdi-view-grid-outline is-ga');
  const addrLabel = el('label', 'link-dialog-addr', {}, addrIcon, prefixEl, addrSpin.element);
  addrLabel.addEventListener('mousedown', (e) => {
    if (!ga || ga.element.contains(e.target)) return;
    e.preventDefault();
    ga.focusEdge();
  });
  addrLabel.addEventListener('click', (e) => { if (ga && !(e.target instanceof HTMLInputElement)) e.preventDefault(); });
  let ga = null;
  let gaKey = '';
  let columns = null;
  function useGa(on) {
    if (!on) { if (ga) { ga.element.replaceWith(addrSpin.element); ga = null; gaKey = ''; } return; }
    const lay = props.layout;
    const key = `${lay.style}|${lay.max ?? ''}`;
    if (ga && gaKey === key) return;
    const old = ga ? ga.element : addrSpin.element;
    ga = createGaInput({ style: lay.style, max: lay.max, value: typed ?? '', onInput: onGaInput, spin: { upTitle: t('Erhöhen'), downTitle: t('Verringern') } });
    gaKey = key;
    old.replaceWith(ga.element);
  }
  const wandBtn = el('button', 'msg-btn link-dialog-wand', { type: 'button', title: t('Nächste freie Adresse'), 'aria-label': t('Nächste freie Adresse'), hidden: '' }, el('span', 'mdi mdi-auto-fix', { 'aria-hidden': 'true' }));
  wandBtn.addEventListener('click', () => {
    if (!ga) return;
    const v = nextFreeAddress(props.layout, ga.getValue(), props.gas, props.refused ?? []);
    if (v == null) return;
    ga.setValue(v);
    onGaInput(v);
    ga.focusEdge();
  });
  const nameSource = () => (viewStorage().getItem(NAME_SOURCE_KEY) === 'name' ? 'name' : 'fn');
  const suggestion = () => {
    const sg = props.suggestions;
    if (!sg) return props.placeholder ?? '';
    const first = nameSource();
    return sg[first] || sg[first === 'fn' ? 'name' : 'fn'] || '';
  };
  const srcBtn = el('button', 'msg-btn link-dialog-wand link-dialog-src', { type: 'button', 'aria-pressed': 'false' }, el('span', 'mdi', { 'aria-hidden': 'true' }));
  function renderSrc() {
    const byName = nameSource() === 'name';
    const label = byName
      ? t('Namensvorschlag aus dem Namen des Kommunikationsobjekts. Klicken, um die Objektfunktion zu verwenden.')
      : t('Namensvorschlag aus der Objektfunktion des Kommunikationsobjekts. Klicken, um den Namen zu verwenden.');
    srcBtn.firstChild.className = `mdi mdi-${byName ? 'format-text' : 'function'}`;
    srcBtn.setAttribute('aria-pressed', String(byName));
    srcBtn.title = label;
    srcBtn.setAttribute('aria-label', label);
    srcBtn.hidden = !props.coms?.length;
    srcBtn.disabled = !!chosen || name.readOnly;
  }
  srcBtn.addEventListener('click', () => {
    viewStorage().setItem(NAME_SOURCE_KEY, nameSource() === 'name' ? 'fn' : 'name');
    if (!chosen && !name.readOnly) name.placeholder = suggestion();
    renderSrc();
    syncBlock();
  });
  const newBox = el('div', 'link-dialog-new', {}, addrLabel, wandBtn, name, srcBtn);
  let typed = null;
  let prevTyped = null;
  let typedName = '';
  let nameEdit = null;
  const normAddr = (a) => { const p = String(a).trim().split('/'); return p.every((x) => /^\d{1,5}$/.test(x)) ? p.map(Number).join('/') : null; };
  const gaIdOf = (v) => {
    const n = normAddr(v);
    return n === null ? null : (props.gas.find((g) => normAddr(g.address) === n)?.id ?? null);
  };
  const fullKey = (a) => {
    const n = normAddr(a);
    if (n === null) return null;
    const k = n.split('/').map(Number);
    return k.length === ({ ThreeLevel: 3, TwoLevel: 2, Free: 1 }[props.layout?.style] ?? 3) ? k : null;
  };
  const cmpKey = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0); } return 0; };
  function placeholderOf(rows) {
    const v = props.layout ? typed : null;
    const key = fullKey(v);
    if (!key) return null;
    const n = normAddr(v);
    if (rows.some((g) => normAddr(g.address) === n)) return null;
    const known = props.gas.find((g) => normAddr(g.address) === n) ?? refusedOf(v);
    return { key, address: key.join('/'), name: known ? known.name ?? '' : typedName, secure: known?.secure, description: known?.description ?? '', id: known?.id, count: known?.count };
  }
  let shownPh = '';
  let lastKey = null;
  function revealAddress(v, instant = false) {
    const key = fullKey(v);
    const jump = !!(key && lastKey && (key[0] !== lastKey[0] || (key.length === 3 && key[1] !== lastKey[1])));
    if (key) lastKey = key;
    const row = list.querySelector('tr[data-block-index="0"]') ?? list.querySelector('tr.selected, tr.is-placeholder');
    if (row) glideCenter(list, row, { jump, instant });
  }
  function onGaInput(v) {
    typed = v;
    const id = gaIdOf(v);
    const ph = placeholderOf(filteredRows())?.address ?? '';
    if (id !== chosen || ph !== shownPh || blockSig() !== shownBlock) { chosen = id; renderList(); }
    renderFields();
    revealAddress(v);
  }
  function blockPlan() {
    const sr = props.series;
    if (props.subject || !props.coms?.length || !sr?.byAddr || !sr.step || !props.layout) return null;
    const key = fullKey(typed);
    if (!key) return null;
    const firstGa = gaIdOf(typed);
    if (!firstGa && resolveFull(typed).error) return null;
    const raw = firstGa ? (nameEdit?.id === firstGa ? nameEdit.value.trim() : '') : typedName.trim();
    const firstName = firstGa ? filled(raw) || gaById(firstGa)?.name || '' : filled(raw) || suggestion();
    return planSeries({ coms: props.coms, layout: props.layout, byAddr: sr.byAddr, step: sr.step, start: key.join('/'), firstGa, source: nameSource(), pattern: hasParam(raw) ? raw : '', firstName });
  }
  const sigOf = (b) => (b ? JSON.stringify([b.error, b.slots.map((x) => [x.address, x.ga, x.create, x.c?.number])]) : '');
  const blockSig = () => sigOf(blockPlan());
  let shownBlock = '';
  function syncBlock() {
    const plan = blockPlan();
    if (sigOf(plan) !== shownBlock) { renderList(); return; }
    if (!plan) return;
    for (const tr of list.querySelectorAll('tr[data-block-index]')) {
      const x = plan.slots[Number(tr.dataset.blockIndex)];
      const td = tr.querySelector('td[data-col="name"]');
      if (!x || x.ga || !td) continue;
      const txt = x.name ?? '';
      if (td.textContent !== txt) td.textContent = txt;
    }
  }
  const blockTip = (c) => `${c.number != null && c.name ? `${c.number}: ${c.name}` : c.label ?? c.number ?? ''}${c.fn ? ` – ${c.fn}` : ''}`;
  const seriesNote = () => (blockPlan()?.error ? t('Keine passende Gruppenadresse mehr frei.') : '');
  const labelOf = () => (many() ? t('Erste Gruppenadresse') : t('Gruppenadresse'));
  const label = el('div', 'link-dialog-label', { text: labelOf() });
  frame.body.append(el('div', 'link-dialog-main', {}, head, search, list, label, pathEl, newBox, error));
  frame.setButtons([ok, cancel]);

  const done = (v) => {
    if (closed) return;
    closed = true;
    columns?.destroy();
    headFit?.disconnect();
    stopGlide(list);
    if (props.layout && props.onRemember && ga) {
      const cur = ga.getValue();
      const res = resolveFull(cur);
      if (!res.error || res.taken) { const n = normAddr(cur); if (n) props.onRemember(n); }
    }
    searchBox.commit();
    searchBox.destroy();
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };
  const gaById = (id) => props.gas.find((g) => g.id === id);

  function renderHead() {
    if (props.subject) {
      const sj = props.subject;
      head.replaceChildren(el('div', 'link-dialog-obj', {}, el('span', `mdi mdi-${sj.icon ?? 'circle-small'} ${sj.iconCls ?? ''}`.trim()), el('span', '', { text: sj.label ?? '' })));
      return;
    }
    const coms = props.coms ?? [];
    const one = coms.length === 1 ? coms[0] : null;
    const comMain = one ? (one.number != null && one.name ? `${one.number}: ${one.name}` : one.label ?? '') : tn(coms.length, '1 Kommunikationsobjekt', '{n} Kommunikationsobjekte');
    const devEl = el('span', 'link-dialog-dev', { text: props.device });
    const parts = [
      el('span', 'link-dialog-sep'),
      el('span', 'mdi mdi-swap-horizontal-bold link-dialog-ko', { 'aria-hidden': 'true' }),
      el('span', 'link-dialog-com', { text: comMain }),
      ...(one?.fn && one.number != null && one.name ? [el('span', 'link-dialog-fn', { text: `– ${one.fn}` })] : []),
      ...(props.size ? [el('span', 'link-dialog-lbl link-dialog-push', { text: t('Größe') }), el('span', 'link-dialog-size', { text: props.size })] : []),
    ];
    const line = el('div', 'link-dialog-obj', {}, deviceIconEl(), devEl, ...parts);
    head.replaceChildren(line);
    headFit?.disconnect();
    const fit = () => {
      const full = String(props.device ?? '');
      const g2d = document.createElement('canvas').getContext?.('2d');
      const w = line.clientWidth;
      if (!g2d || !w) { line.title = ''; return; }
      const cs = getComputedStyle(devEl);
      g2d.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const gap = parseFloat(getComputedStyle(line).columnGap) || 0;
      const others = [...line.children].filter((c) => c !== devEl).reduce((s, c) => s + c.getBoundingClientRect().width, 0) + gap * (line.children.length - 1);
      const text = fitMiddle(full, '', w - others - 1, (s) => g2d.measureText(s).width);
      if (devEl.textContent !== text) devEl.textContent = text;
      line.title = text === full ? '' : `${full} · ${comMain}${props.size ? ` · ${props.size}` : ''}`;
    };
    if (typeof ResizeObserver === 'function') {
      headFit = new ResizeObserver(fit);
      headFit.observe(line);
    }
    fit();
  }

  const filteredRows = () => props.gas.filter((g) => query.empty || query.match((k) => linkGet(g, k)));
  function renderList() {
    columns?.destroy();
    columns = null;
    const top = list.scrollTop;
    const rows = filteredRows();
    const plan = blockPlan();
    shownBlock = sigOf(plan);
    const slotOf = new Map((plan?.slots ?? []).map((x) => [x.address, x]));
    if (chosen && !(props.layout ? props.gas : rows).some((g) => g.id === chosen)) chosen = null;
    const defs = LINK_COLUMNS.filter((c) => c.key !== 'ko' || many());
    const st = columnState(COLS_KEY, defs);
    const allCols = defs.map((c) => ({ ...c, title: c.title ? t(c.title) : '' }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = [...allCols.filter((c) => c.pinned), ...st.order.filter((k) => !st.hidden.has(k) && byKey.has(k)).map((k) => byKey.get(k))];
    const narrow = (c) => (c.pinned || c.fixedWidth) && c.key !== 'ko';
    const narrowCell = (c, secure) => el('td', 'is-narrow', {}, ...(c.key === 'icon'
      ? [el('span', 'mdi mdi-view-grid-outline is-ga')]
      : secure ? [el('span', 'secure-icon mdi mdi-shield-lock')] : []));
    const countCell = (g) => {
      const n = Number(g.count) || 0;
      const td = el('td', 'is-count', { text: g.count === undefined ? '' : String(n) });
      if (n > 0 && props.tip) {
        const redraw = () => refreshTip(td);
        td.addEventListener('pointerenter', () => props.tip.assocs(g.id, { onLoad: redraw, retry: true }));
        setTip(td, () => gaTipContent({ text: g.address, name: g.name, dpt: props.tip.dpt(g.id), res: props.tip.assocs(g.id, { onLoad: redraw }) }), { delay: 0, at: 'element' });
      }
      return td;
    };
    const cell = (g, c, slot = null) => (narrow(c)
      ? narrowCell(c, g.secure)
      : c.key === 'count' ? countCell(g)
      : c.key === 'ko' ? el('td', 'is-ko', { text: slot?.c?.number != null ? String(slot.c.number) : '' })
      : el('td', '', { text: (c.key === 'address' ? g.address : c.key === 'name' ? g.name : g.description) ?? '' }));
    const body = el('tbody');
    const ph = placeholderOf(rows);
    shownPh = ph?.address ?? '';
    const first = plan?.slots[0] ?? null;
    const inserts = [];
    if (ph) inserts.push({ ...ph, name: first && !first.ga ? first.name : ph.name, slot: first?.address === ph.address ? first : null, ph: true });
    for (const x of plan?.slots ?? []) {
      if (rows.some((g) => normAddr(g.address) === x.address) || (ph && x === first)) continue;
      inserts.push({ key: x.address.split('/').map(Number), address: x.address, ...(x.ga ? { name: props.series.byAddr.get(x.address)?.name ?? '', id: x.ga, count: props.series.byAddr.get(x.address)?.count } : { name: x.name ?? '' }), description: '', slot: x });
    }
    inserts.sort((m, n) => cmpKey(m.key, n.key));
    const slotMark = (tr, x) => {
      if (!x) return;
      tr.classList.add('is-block');
      tr.dataset.blockIndex = String(plan.slots.indexOf(x));
      tr.title = blockTip(x.c);
    };
    const insRow = (ins) => {
      const val = (c) => (c.key === 'address' ? ins.address : c.key === 'name' ? ins.name : ins.description);
      const listedOut = !ins.ph && !!ins.slot?.ga;
      const tr = el('tr', listedOut ? 'is-listed-out' : 'is-placeholder', { 'aria-disabled': 'true', ...(ins.ph && { 'data-placeholder': ins.address }) }, ...cols.map((c) => (narrow(c)
        ? narrowCell(c, ins.secure)
        : c.key === 'count' ? countCell({ id: ins.id, address: ins.address, name: ins.name, count: ins.count })
        : c.key === 'ko' ? el('td', 'is-ko', { text: ins.slot?.c?.number != null ? String(ins.slot.c.number) : '', 'data-col': c.key })
        : el('td', '', { text: val(c) ?? '', 'data-col': c.key }))));
      slotMark(tr, ins.slot);
      return tr;
    };
    for (const g of rows) {
      const k = fullKey(g.address);
      while (inserts.length && k && cmpKey(k, inserts[0].key) > 0) body.append(insRow(inserts.shift()));
      const slot = slotOf.get(normAddr(g.address)) ?? null;
      const tr = el('tr', g.id === chosen ? 'selected' : '', { 'data-ga': g.id }, ...cols.map((c) => cell(g, c, slot)));
      slotMark(tr, slot);
      tr.addEventListener('click', () => {
        if (props.layout) {
          if (chosen === g.id) { chosen = null; typed = prevTyped ?? typed; prevTyped = null; }
          else { if (!chosen) prevTyped = typed; chosen = g.id; typed = g.address; }
        } else chosen = chosen === g.id ? null : g.id;
        renderList(); renderFields();
      });
      onDoubleClick(tr, () => { chosen = g.id; done({ ga: g.id }); });
      body.append(tr);
    }
    for (const ins of inserts) body.append(insRow(ins));
    const table = el('table');
    const colEls = new Map(cols.map((c) => [c.key, el('col', '', narrow(c) ? { style: `width:${NARROW_W}px` } : c.key === 'ko' ? { style: `width:${KO_W}px` } : st.widths[c.key] ? { style: `width:${st.widths[c.key]}px` } : {})]));
    const head = (c) => (c.key === 'icon' ? el('th', 'is-narrow', { 'data-key': c.key, 'aria-hidden': 'true' })
      : c.headIcon ? el('th', 'is-narrow', { 'data-key': c.key, title: c.title, 'aria-label': c.title }, el('span', `mdi mdi-${c.headIcon} head-icon`, { 'aria-hidden': 'true' }))
        : el('th', c.key === 'count' ? 'is-count' : '', { 'data-key': c.key, ...(c.key === 'count' ? { title: t('Anzahl der Verknüpfungen') } : c.key === 'ko' ? { title: t('Kommunikationsobjekt, das diese Gruppenadresse bekommt') } : {}) },el('span', '', { text: c.title })));
    const thead = el('thead', '', {}, el('tr', '', {}, ...cols.map(head)));
    let fixed = false;
    const pin = () => {
      if (fixed) return;
      fixed = true;
      thead.querySelectorAll('th[data-key]').forEach((th) => { const col = colEls.get(th.dataset.key); if (!col.style.width && th.offsetWidth) col.style.width = `${Math.floor(th.getBoundingClientRect().width)}px`; });
      table.style.tableLayout = 'fixed';
    };
    columns = wireColumns(thead, st, allCols, {
      width: (th) => th.offsetWidth,
      setWidth: (c) => { pin(); colEls.get(c.key).style.width = `${st.widths[c.key]}px`; },
      resetWidth: (c) => {
        colEls.get(c.key).style.width = '';
        if (!Object.keys(st.widths).length) { fixed = false; table.style.tableLayout = ''; colEls.forEach((col) => { col.style.width = ''; }); }
      },
      onChange: renderList,
    });
    if (cols.some((c) => !narrow(c) && st.widths[c.key])) { table.style.tableLayout = 'fixed'; fixed = true; }
    table.append(el('colgroup', '', {}, ...colEls.values()), thead, body);
    list.replaceChildren(table, ...(rows.length || ph ? [] : [el('div', 'link-dialog-empty', { text: t('Keine passende Gruppenadresse.') })]));
    if (plan) list.scrollTop = top;
  }

  const okText = () => {
    const plan = blockPlan();
    return (plan ? plan.slots.some((x) => x.create) : !chosen) ? t('Erstellen & Verbinden') : t('Verbinden');
  };
  function renderFields() { renderFields0(); renderSrc(); renderHint(); }
  function renderHint() {
    const hint = many() && (!error.textContent || error.classList.contains('is-hint'));
    error.classList.toggle('is-hint', hint);
    if (hint) { error.textContent = t('Die obige und die folgenden Gruppenadressen werden den gewählten Kommunikationsobjekten zugewiesen.'); error.title = error.textContent; }
  }
  function setMsg(msg) { error.classList.remove('is-hint'); error.textContent = msg; error.title = msg; }
  function renderFields0() {
    const g = chosen ? gaById(chosen) : null;
    const tg = props.target;
    pathEl.replaceChildren(...(g?.path ?? tg?.path ?? []).flatMap((p, i) => [
      ...(i ? [el('span', 'mdi mdi-chevron-right')] : []), el('span', `mdi mdi-${p.icon ?? 'view-grid-outline'} ${p.iconCls ?? ''}`.trim()), el('span', '', { text: p.text }),
    ]));
    if (props.layout) {
      addrLabel.classList.add('is-full');
      prefixEl.textContent = '';
      if (typed === null) typed = props.layout.first ?? '';
      useGa(true);
      ga.setReadOnly(false);
      wandBtn.hidden = false;
      wandBtn.disabled = nextFreeAddress(props.layout, '', props.gas, props.refused ?? []) === null;
      if (ga.getValue() !== typed) ga.setValue(typed);
      if (g) {
        addrLabel.classList.remove('is-invalid');
        ga.setInvalid(false);
        if (nameEdit && nameEdit.id !== g.id) nameEdit = null;
        name.value = nameEdit ? nameEdit.value : g.name ?? '';
        name.placeholder = '';
        name.readOnly = false;
        name.classList.remove('is-locked');
        ok.textContent = okText();
        ok.disabled = false;
        setMsg(seriesNote());
        return;
      }
      nameEdit = null;
      name.value = typedName;
      name.placeholder = suggestion();
      name.readOnly = false;
      ok.textContent = okText();
      check();
      return;
    }
    if (g) {
      prefixEl.textContent = '';
      addrLabel.classList.remove('is-invalid');
      useGa(false);
      wandBtn.hidden = true;
      addr.value = g.address;
      name.value = g.name ?? '';
      name.placeholder = '';
      addr.readOnly = true; addrSpin.sync();
      name.readOnly = true;
      ok.textContent = t('Verbinden');
      ok.disabled = false;
      error.textContent = '';
      return;
    }
    useGa(false);
    wandBtn.hidden = true;
    addr.readOnly = !tg; addrSpin.sync();
    name.readOnly = !tg;
    prefixEl.textContent = tg ? `${tg.prefix}/` : '';
    if (!tg) { addr.value = ''; name.value = ''; }
    else if (addr.value === '' || addr.dataset.free !== String(tg.free)) { addr.value = tg.free ?? ''; addr.dataset.free = String(tg.free); }
    addrSpin.setRange(0, tg?.max ?? 255);
    name.placeholder = suggestion();
    ok.textContent = t('Erstellen & Verbinden');
    check();
  }
  const refusedOf = (address) => {
    const key = normAddr(address);
    return key === null ? null : (props.refused ?? []).find((r) => normAddr(r.address) === key) ?? null;
  };
  function takenText(address) {
    const info = refusedOf(address);
    if (!info) return t('Adresse {address} ist schon vergeben.', { address });
    const dptPart = info.dpt ? (info.size ? t('DPT {dpt} ({size})', { dpt: info.dpt, size: info.size }) : t('DPT {dpt}', { dpt: info.dpt })) : info.size ?? '';
    return dptPart ? t('Schon vergeben: {detail} – {reason}', { detail: dptPart, reason: info.reason }) : t('Schon vergeben – {reason}', { reason: info.reason });
  }
  function resolveFull(textIn) {
    const lay = props.layout;
    const text = String(textIn).trim();
    const bad = { error: t('Ungültige Adresse.') };
    const taken = (a, path = []) => ({ error: takenText(a), path, refused: refusedOf(a), taken: true });
    if (lay.style === 'Free') {
      if (!/^\d{1,5}$/.test(text)) return bad;
      const n = Number(text);
      if (n < 1 || n > 65535) return bad;
      if (lay.used?.has(n)) return taken(String(n));
      const range = (lay.ranges ?? []).filter((r) => n >= r.start && n <= r.end).sort((a, b) => b.depth - a.depth)[0];
      if (!range) return { error: t('Kein Gruppenbereich enthält die Adresse {address}.', { address: String(n) }) };
      return { parent: range.id, address: n, groups: [], path: [] };
    }
    const two = lay.style === 'TwoLevel';
    const m = (two ? /^(\d{1,2})\/(\d{1,4})$/ : /^(\d{1,2})\/(\d{1,2})\/(\d{1,3})$/).exec(text);
    if (!m) return bad;
    const [main, middle, sub] = two ? [Number(m[1]), null, Number(m[2])] : [Number(m[1]), Number(m[2]), Number(m[3])];
    if (main > 31 || (middle !== null && middle > 7) || sub > (lay.max ?? (two ? 2047 : 255))) return bad;
    if (main === 0 && !middle && sub === 0) return bad;
    const shown = two ? `${main}/${sub}` : `${main}/${middle}/${sub}`;
    const mainNode = (lay.mains ?? []).find((x) => x.address === main) ?? null;
    const midNode = two ? null : mainNode?.middles?.find((x) => x.address === middle) ?? null;
    const path = [mainNode, midNode].filter(Boolean).map((n, i) => ({ text: `${n.address} ${n.name ?? ''}`.trim(), icon: 'view-grid-outline', iconCls: i ? 'is-ga-middle' : 'is-ga-main' }));
    if ((two ? mainNode : midNode)?.used?.has(sub)) return taken(shown, path);
    const groups = [];
    if (!mainNode) groups.push({ level: 'main', address: main, parent: null });
    if (!two && !midNode) groups.push({ level: 'middle', address: middle, parent: mainNode?.id ?? null });
    return { parent: (two ? mainNode : midNode)?.id ?? null, address: sub, groups, path };
  }
  let resolved = null;
  function check() {
    const tg = props.target;
    if (chosen) return true;
    let msg = '';
    if (props.layout) {
      resolved = resolveFull(ga ? ga.getValue() : addr.value);
      msg = resolved.error ?? '';
      addrLabel.classList.toggle('is-invalid', !!msg);
      ga?.setInvalid(!!msg);
      pathEl.replaceChildren(...(resolved.path ?? []).flatMap((p, i) => [
        ...(i ? [el('span', 'mdi mdi-chevron-right')] : []), el('span', `mdi mdi-${p.icon} ${p.iconCls}`), el('span', '', { text: p.text }),
      ]));
      const lock = resolved.refused ?? null;
      if (lock) {
        name.value = lock.name ?? '';
        name.placeholder = '';
        name.readOnly = true;
        name.classList.add('is-locked');
      } else if (name.classList.contains('is-locked')) {
        name.value = typedName;
        name.placeholder = suggestion();
        name.readOnly = false;
        name.classList.remove('is-locked');
      }
    } else if (!tg) {
      msg = props.twoLevel ? t('Keine Hauptgruppe für eine neue Gruppenadresse – bitte eine vorhandene wählen.')
        : t('Keine Mittelgruppe für eine neue Gruppenadresse – bitte eine vorhandene wählen.');
    } else {
      const n = parseNumber(addr.value, true);
      if (n === null || n < 0 || n > (tg.max ?? 255) || ((tg.zero ?? tg.prefix === '0/0') && n === 0)) msg = t('Ungültige Adresse.');
      else if (tg.used?.has(n)) msg = takenText(`${tg.prefix}/${n}`);
    }
    setMsg(msg || seriesNote());
    ok.disabled = !!msg;
    renderHint();
    return !msg;
  }
  const filled = (raw) => fillName(raw, suggestion());
  const patternOf = (raw) => (hasParam(raw) ? { pattern: raw } : {});
  function submit() {
    if (chosen) {
      const raw = props.layout && nameEdit?.id === chosen ? name.value.trim() : '';
      const nv = filled(raw);
      done(nv && nv !== (gaById(chosen)?.name ?? '') ? { ga: chosen, name: nv, ...patternOf(raw) } : { ga: chosen, ...patternOf(raw) });
      return;
    }
    if (!check()) return;
    const raw = name.value.trim();
    if (props.layout) { done({ create: { parent: resolved.parent, address: resolved.address, name: filled(raw) || suggestion(), groups: resolved.groups }, ...patternOf(raw) }); return; }
    done({ create: { parent: props.target.parent, address: parseNumber(addr.value, true), name: filled(raw) || suggestion() }, ...patternOf(raw) });
  }

  const searchBox = createSearchBox(search, { theme: 'verbinden-ga', inherit: false,
     fields: LINK_FIELDS, gaStyle: styleOf(props),
    onChange: (v, q) => { text = v; query = q ?? compileQuery(v, LINK_FIELDS, { gaStyle: styleOf(props) }); renderList(); renderFields(); } });
  addr.addEventListener('input', () => { if (props.layout) typed = addr.value; check(); });
  name.addEventListener('input', () => {
    if (!props.layout || name.readOnly) return;
    if (chosen) nameEdit = { id: chosen, value: name.value }; else typedName = name.value;
    const phName = list.querySelector('tr.is-placeholder td[data-col="name"]');
    if (phName && !chosen) phName.textContent = typedName;
    syncBlock();
  });
  for (const inp of [addr, name, searchInput, addrLabel]) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && inp !== searchInput) { e.preventDefault(); submit(); } });
  list.tabIndex = -1;
  list.addEventListener('keydown', (e) => {
    const dir = countKey(e);
    if (!dir || !ga) return;
    e.preventDefault();
    ga.step(dir);
  });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  guardDialogEsc(dlg, search, () => done(null));
  let escState = null;
  dlg.addEventListener('keydown', (e) => {
    escState = e.key === 'Escape' ? { small: !!e.target?.closest?.('.search-builder-popup') || !!searchInput.value.trim() } : null;
  }, true);
  dlg.addEventListener('keydown', (e) => {
    const st = escState;
    escState = null;
    if (e.key !== 'Escape' || !st || st.small || e.defaultPrevented) return;
    if (document.querySelector('.ctx-menu, .col-menu, .ui-select-list')) return;
    e.preventDefault();
    done(null);
  });

  renderHead();
  if (props.layout && props.layout.first != null && !chosen) { typed = props.layout.first; chosen = gaIdOf(typed); }
  renderList();
  renderFields();
  frame.open(host);
  if (props.layout && typed) revealAddress(typed, true);
  if (ga) ga.focusEdge();
  else {
    (props.target || props.layout ? addr : searchInput).focus();
    if (props.target || props.layout) addr.select?.();
  }

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      const style = styleOf(props);
      props = { ...props, ...next };
      if (styleOf(props) !== style) { searchBox.update({ gaStyle: styleOf(props) }); query = compileQuery(text, LINK_FIELDS, { gaStyle: styleOf(props) }); }
      frame.setTitle(titleOf());
      label.textContent = labelOf();
      renderHead();
      renderList();
      renderFields();
    },
    destroy() { done(null); },
  };
}

export const openLinkDialog = (props) => createLinkDialog(document.body, props).result;
