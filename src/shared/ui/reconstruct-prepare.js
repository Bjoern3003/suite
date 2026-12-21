import { el } from './dom.js';
import { uiSelect } from './ui-select.js';
import { t } from './i18n.js';
import { DEVICE_ICON, DEVICE_ICON_CLS } from './device-icon.js';
import { appCatalogIndex, mergeHardware, reconstructPlan, applicationText } from '../core/line-scan-catalog.js';
import { ACTIONABLE, PARAMS_TEXT, PARAMS_TITLE, APPLY_TITLE, SKIP_TEXT, ADOPT_BLOCK, blockText, applyDefault, paramMode, applyKnown, shownMode, applicationCell, catalogCell, productLabel } from './reconstruct-run.js';

const READ_IDS = new Set(['memory', 'params', 'groups']);

function productSelect(r, plan, key, onPick, { empty = false } = {}) {
  const sel = uiSelect('tool-select product-choice', { 'aria-label': t('Produkt wählen'), 'data-product': String(r.ia), ...(!r.application && !r.appFromProject && { title: t('Das Gerät meldet keine Applikation – Produkt bitte wählen.') }) },
    plan.products.map((p, i) => ({ value: String(i), label: productLabel(p) })), empty ? { placeholder: t('Produkt wählen') } : {});
  if (empty && !key) sel.value = '';
  else sel.value = String(Math.max(0, plan.products.findIndex((p) => p.key === (key ?? plan.selected?.key))));
  sel.addEventListener('click', (e) => e.stopPropagation());
  sel.addEventListener('change', () => onPick(plan.products[Number(sel.value)].key));
  return sel;
}

function reconstructableCell(r) {
  const m = shownMode(r);
  return m ? el('span', `diag-params is-${m}`, { title: t(PARAMS_TITLE[m]) }, el('span', 'diag-params-text', { text: t(PARAMS_TEXT[m]) })) : '';
}

function blockedText(row, plan) {
  const app = row.application?.empty || !row.application ? '' : applicationText(row.application);
  if (plan.reason === 'conflict') return blockText(row, 'conflict');
  if (plan.reason === 'appDiffers') return blockText(row, 'appDiffers');
  if (plan.reason === 'tunnel') return blockText(row, 'tunnel');
  if (plan.reason === 'noApplication') return row.application?.empty ? t('Im Gerät {address} ist keine Applikation geladen.', { address: row.address }) : blockText(row, 'noApplication');
  if (plan.reason === 'noProducts') {
    return row.match?.status === 'other'
      ? t('Kein passendes Produkt: Für die Applikation {app} gibt es im Projektkatalog und im globalen Katalog nur andere Versionen ({versions}).', { app, versions: row.match.versions.join(', ') })
      : t('Kein passendes Produkt: Die Applikation {app} gibt es weder im Projektkatalog noch im globalen Katalog.', { app });
  }
  return t(SKIP_TEXT[plan.reason] ?? ADOPT_BLOCK.noProducts);
}

async function defaultCatalogs(api, project) {
  const [projectList, global] = await Promise.all([api.projects.catalog.list(project), api.catalog.list().catch(() => [])]);
  return { project: projectList, global };
}

export async function loadPrepared({ api, project, rowsFor, catalogs }) {
  if (!project) return { rows: rowsFor(null), index: null };
  let lists = null;
  try { lists = catalogs ? await catalogs() : await defaultCatalogs(api, project); } catch { lists = null; }
  const index = lists ? appCatalogIndex(lists) : null;
  const rows = rowsFor(index);
  if (!index) return { rows, index: null };
  const hw = new Map();
  await Promise.all(rows.flatMap((r) => r.match?.products ?? []).map(async (p) => {
    const key = `${p.source}|${p.pid}|${p.appId}`;
    if (hw.has(key)) return;
    hw.set(key, []);
    try {
      const res = await (p.source === 'project' ? api.projects?.catalog?.hardware?.(project, p.pid, p.appId) : api.catalog?.hardware?.(p.pid, p.appId));
      if (Array.isArray(res)) hw.set(key, res);
    } catch { }
  }));
  return { rows: rows.map((r) => (r.match ? { ...r, match: mergeHardware(r.match, (src, pid, appId) => hw.get(`${src}|${pid}|${appId}`)) } : r)), index };
}

export function createPrepared(rows, { project = '', canAdd = true, readOnly = false, index = null, parts = { params: true, groups: true } } = {}) {
  const choice = new Map();
  const apply = new Map();
  const p = { rows, project, index, parts: { ...parts }, choice, apply, hold: null };
  p.setData = (nextRows, nextIndex) => { p.rows = nextRows; p.index = nextIndex; };
  p.planOf = (r) => reconstructPlan(r, { productKey: choice.get(r.ia) ?? null });
  p.applyOf = (r) => (apply.has(r.ia) ? apply.get(r.ia) : applyDefault(paramMode(r)));
  p.applyChoice = (r) => (!p.parts.params ? { params: false } : applyKnown(r) ? { params: p.applyOf(r) } : {});
  const shape = (plan, r) => {
    const wantP = p.parts.params && !(applyKnown(r) && !p.applyOf(r) && !p.parts.groups);
    const wantG = p.parts.groups;
    const keep = (s) => !READ_IDS.has(s.id) || (s.id === 'params' ? wantP : s.id === 'groups' ? wantG : wantP || wantG);
    const steps = plan.steps.filter(keep);
    const only = steps.some((s) => s.id === 'memory') && p.parts.params !== p.parts.groups ? (p.parts.params ? 'params' : 'groups') : null;
    return { ...plan, steps, ...(only && { only }) };
  };
  p.selection = () => ({
    plans: p.rows.map((r) => ({ r, plan: p.planOf(r) })).filter(({ plan }) => ACTIONABLE.has(plan.kind)).map(({ r, plan }) => ({ r, plan: shape(plan, r) })),
    choice, applyChoice: p.applyChoice, parts: { ...p.parts },
  });
  p.needsChoice = (r) => { const plan = reconstructPlan(r); return plan.kind !== 'blocked' && plan.ambiguous && !choice.has(r.ia); };
  p.why = () => {
    if (!project) return t('Kein Projekt gewählt – die Rekonstruktion braucht ein Projekt.');
    if (readOnly) return t('Das Projekt wird in einem anderen Fenster bearbeitet – die Rekonstruktion ins Projekt ist hier gesperrt.');
    if (!canAdd) return t('In diesem Projekt können keine Geräte angelegt werden.');
    if (!p.index) return t('Die Kataloge des Projekts sind nicht verfügbar.');
    if (p.hold?.()) return t('Der Online-Katalog wird gerade durchsucht bzw. geladen – bitte warten.');
    if (!p.rows.length) return t('Es sind keine Geräte zum Rekonstruieren vorhanden.');
    if (!p.selection().plans.length) return p.rows.length === 1 ? blockedText(p.rows[0], p.planOf(p.rows[0])) : t('Kein Gerät lässt sich rekonstruieren – die Gründe stehen in der Liste.');
    const open = p.rows.filter(p.needsChoice);
    if (open.length === 1) return t('Für {address} ein Produkt wählen.', { address: open[0].address });
    if (open.length) return t('Für {n} Geräte ein Produkt wählen.', { n: open.length });
    return '';
  };
  return p;
}

function checkRow(text, checked, onChange, attrs = {}) {
  const input = el('input', 'project-check', { type: 'checkbox', ...attrs });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return { input, row: el('label', 'project-check-row', {}, input, el('span', '', { text })) };
}

export function createPrepareView(prepared, { onChange, online = null } = {}) {
  const what = el('div', 'recon-what', {});
  const list = el('div', 'recon-prep-list', { role: 'list' });
  const element = el('div', 'recon-prep', {}, el('p', 'recon-prep-note', { text: t('Die Programmierung wird aus dem Gerät gelesen (nur lesende Telegramme) und ins Projektgerät übernommen. Vorher legt der Editor eine automatische Sicherung an.') }), what, list);
  const changed = () => onChange?.();

  function drawWhat() {
    const params = checkRow(t('Parameter'), prepared.parts.params, (on) => { prepared.parts.params = on; drawList(); changed(); }, { 'data-part': 'params' });
    const groups = checkRow(t('Gruppenadressen und Verknüpfungen'), prepared.parts.groups, (on) => { prepared.parts.groups = on; drawList(); changed(); }, { 'data-part': 'groups' });
    what.replaceChildren(el('span', 'recon-what-title', { text: t('Was lesen?') }), params.row, groups.row);
  }

  function block(r) {
    const plan = prepared.planOf(r);
    const blocked = plan.kind === 'blocked';
    const name = `${r.address} ${r.name || plan.product?.name || ''}`.trim();
    const fields = [];
    const field = (label, value, attrs = {}) => fields.push(el('dt', 'recon-prep-label', { text: label }), el('dd', 'recon-prep-value', attrs, value));
    field(t('Applikation'), applicationCell(r) ?? '', { 'data-field': 'application' });
    field(t('Katalog'), catalogCell(r) ?? '', { 'data-field': 'catalog' });
    if (!blocked) field(t('Aktion'), plan.kind === 'add' ? t('anlegen') : t('ergänzen'), { 'data-field': 'action' });
    if (!blocked) {
      field(t('Produkt'), plan.projectProduct ? productLabel({ name: plan.projectProduct.text || plan.projectProduct.orderNumber, orderNumber: plan.projectProduct.text ? plan.projectProduct.orderNumber : '' }) : plan.ambiguous ? productSelect(r, plan, prepared.choice.get(r.ia), (key) => { prepared.choice.set(r.ia, key); changed(); }, { empty: true }) : plan.product ? productLabel(plan.product) : '', { 'data-field': 'product' });
    }
    field(t('Rekonstruierbar'), reconstructableCell(r), { 'data-field': 'reconstructable' });
    if (!blocked && applyKnown(r)) {
      const warn = el('span', 'diag-params-warn mdi mdi-alert-outline', { 'aria-hidden': 'true' });
      const box = checkRow(t('Parameter übernehmen'), prepared.applyOf(r), (on) => { prepared.apply.set(r.ia, on); sync(); changed(); }, { 'data-apply': String(r.ia) });
      const sync = () => {
        const on = prepared.applyOf(r);
        const forced = on && paramMode(r) === 'no';
        warn.hidden = !forced;
        box.row.classList.toggle('is-forced', forced);
        box.row.title = t(forced ? APPLY_TITLE.forced : on ? APPLY_TITLE.on : APPLY_TITLE.off);
        box.input.disabled = !prepared.parts.params;
      };
      sync();
      field('', el('span', 'recon-prep-apply', {}, box.row, warn), { 'data-field': 'apply' });
    }
    const onl = online?.stateOf(r.ia);
    if (onl) field(t('Online-Katalog'), onlineCell(r, onl), { 'data-field': 'online' });
    const why = blocked ? el('div', 'recon-prep-why', {}, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', '', { text: blockedText(r, plan) })) : null;
    return el('section', `recon-prep-device${blocked ? ' is-blocked' : ''}`, { role: 'listitem', 'data-device': String(r.ia) },
      el('div', 'recon-prep-head', {}, el('span', `mdi mdi-${DEVICE_ICON} ${DEVICE_ICON_CLS}`, { 'aria-hidden': 'true' }), el('span', 'recon-name', { text: name, title: name })),
      el('dl', 'recon-prep-fields', {}, ...fields), why);
  }

  function onlineCell(r, st) {
    const box = el('div', 'recon-prep-online', { 'data-online': st.status });
    const note = (text, cls = '') => box.append(el('span', `recon-prep-online-note${cls}`, { text }));
    if (st.status === 'loading') note(t('Wird im Online-Katalog gesucht …'));
    else if (st.status === 'noIndex') note(t('Kein Index des Online-Katalogs – im Dialog „Online-Katalog“ des Katalogs aktualisieren.'));
    else if (st.status === 'error') note(t('Online-Katalog nicht erreichbar: {grund}', { grund: st.error }), ' is-error');
    else if (st.status === 'none') note(st.others.length ? t('Im Online-Katalog nur Version {versions}.', { versions: st.others.join(', ') }) : t('Nicht im Online-Katalog.'));
    else {
      const busy = st.status === 'downloading';
      const SHOW = 5;
      for (const it of st.items.slice(0, SHOW)) {
        const label = [it.name, it.order, it.manufacturer].filter(Boolean).join(' · ');
        const btn = el('button', 'msg-btn recon-prep-online-load', { type: 'button', 'data-action': 'reconstruct-online-load', 'data-online-id': it.id, disabled: busy || undefined, title: t('Produktdaten aus dem Online-Katalog laden und in den globalen Katalog übernehmen') },
          el('span', `mdi mdi-${busy ? 'loading mdi-spin' : 'cloud-download-outline'}`, { 'aria-hidden': 'true' }), el('span', '', { text: busy ? t('Wird geladen …') : t('Aus dem Online-Katalog laden') }));
        btn.addEventListener('click', (e) => { e.stopPropagation(); online.load(r, it); });
        box.append(el('div', 'recon-prep-online-hit', {}, el('span', 'recon-prep-online-name', { text: label, title: label }), btn));
      }
      if (st.items.length > SHOW) note(t('… und {n} weitere Produkte mit dieser Applikation', { n: st.items.length - SHOW }));
      if (st.others.length) note(t('Im Online-Katalog außerdem die Versionen {versions}.', { versions: st.others.join(', ') }));
      if (st.status === 'failed') note(st.error, ' is-error');
    }
    return box;
  }

  const drawList = () => list.replaceChildren(...prepared.rows.map(block));
  function refresh() {
    drawWhat();
    drawList();
  }
  refresh();
  return { element, refresh, redraw: drawList };
}
