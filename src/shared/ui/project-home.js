import { el, NO_AUTOFILL } from './dom.js';
import { singleLine } from '../core/format.js';
import { fitMiddleRange, ELLIPSIS } from '../core/text-fit.js';
import { compileQuery } from '../core/search-query.js';
import { createSearchBox } from './search-box.js';
import { createUiSelect } from './ui-select.js';
import { createUiMultiSelect } from './ui-multiselect.js';
import { t, locale } from './i18n.js';
import { collatorFor } from './collator.js';
import { openTileMenu, wireTile } from './tile-kit.js';
import { N_ } from '../core/i18n.js';
import { deviceIconEl } from './device-icon.js';

const CONFLICT_NOTE = N_('Nicht übernommene Änderungen gefunden (das Änderungsprotokoll passte nicht zur Projektdatei). Sie sind gesichert in „{file}“ im Ordner knxproj des Projekts.');
const CONFLICT_SHORT = N_('Nicht übernommene Änderungen');
const TIP_LINES = 8, TIP_CHARS = 400;
export function clipDescription(text) {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  let out = raw.split('\n').slice(0, TIP_LINES).join('\n');
  if (out.length > TIP_CHARS) out = out.slice(0, TIP_CHARS).trimEnd();
  return out.length < raw.length ? `${out}${ELLIPSIS}` : out;
}
const DAMAGED_NOTE = N_('Projektdateien beschädigt – bitte eine Sicherung wiederherstellen oder neu importieren');
import { commentPlain } from '../core/rtf.js';
import { COMPLETION_STATUS, PROJECT_TYPES } from '../core/project-info.js';
import { setTip } from './tooltip.js';
import { setImageSrc } from '../platform/api-client.js';
import { scaleCover } from '../core/cover-scale.js';
import { upgradeTarget, etsClassOf } from '../core/schema-caps.js';
import { tagBars, schemaBadge, schemaOfNamespace, etsOfNamespace, allTags, keyOf } from './project-tags.js';
import { viewStorage } from '../platform/view-storage.js';
import { createToolbarFit } from './toolbar-fit.js';

const SORT_KEY = 'openknx.prj.home.sort';
const SORTS = ['modified', 'name', 'created'];
const TAGS_KEY = 'openknx.prj.home.tags';
const NO_TAGS = 'none';
const HOME_FIELDS = [
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name des Projekts') },
  { key: 'beschreibung', kind: 'text', label: N_('Beschreibung'), desc: N_('Beschreibung des Projekts') },
];
const HOME_OPTIONS = { named: false };
const isKnxproj = (f) => /\.knxproj$/i.test(f?.name ?? '');

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString(locale(), { dateStyle: 'medium' })} ${d.toLocaleTimeString(locale(), { timeStyle: 'medium' })}`;
};

function loadSort() {
  try { const v = viewStorage().getItem(SORT_KEY); return SORTS.includes(v) ? v : 'modified'; } catch { return 'modified'; }
}
function loadTagSel() {
  try { viewStorage().removeItem(TAGS_KEY); } catch { }
  try { const v = JSON.parse(sessionStorage.getItem(TAGS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
const time = (iso) => Date.parse(iso) || 0;

export function createProjectHome(host, props) {
  let p = { projects: [], selected: null, open: [], ...props };
  let filter = compileQuery('', HOME_FIELDS, HOME_OPTIONS);
  let sort = loadSort();
  let tagSel = new Set(loadTagSel());
  let menu = null;
  const coverCache = new Map();
  const ac = new AbortController();

  const toolBtn = (action, icon, label, ...more) => el('button', 'tool-btn', { type: 'button', 'data-action': action }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }), ...more);
  const newBtn = toolBtn('new', 'plus', t('Neues Projekt'));
  newBtn.title = t('Neues, leeres Projekt anlegen');
  newBtn.addEventListener('click', () => p.onNew?.());
  const fileInput = el('input', '', { type: 'file', accept: '.knxproj', hidden: true, 'data-action': 'import-file' });
  fileInput.addEventListener('change', () => { const files = [...fileInput.files]; fileInput.value = ''; if (files.length) p.onImport?.(files); });
  const importBtn = toolBtn('import', 'download', t('Importieren'));
  importBtn.title = t('ETS-Projektdatei (.knxproj) als neues Projekt importieren');
  importBtn.addEventListener('click', () => fileInput.click());
  const exportBtn = toolBtn('export', 'upload', t('Exportieren'));
  exportBtn.addEventListener('click', () => { if (current()) p.onExport?.(p.selected); });
  const shareBtn = toolBtn('share', 'share-variant-outline', t('Teilen'));
  shareBtn.addEventListener('click', () => { if (current()) p.onShare?.(p.selected); });
  const sortSelect = createUiSelect(null, {
    cls: 'tool-select home-sort-select', attrs: { 'aria-label': t('Sortieren'), title: t('Sortieren'), 'data-action': 'sort' }, value: sort,
    options: [{ value: 'modified', label: t('Zuletzt geändert') }, { value: 'name', label: t('Name') }, { value: 'created', label: t('Erstellt') }],
  });
  sortSelect.element.addEventListener('change', () => {
    sort = SORTS.includes(sortSelect.element.value) ? sortSelect.element.value : 'modified';
    try { viewStorage().setItem(SORT_KEY, sort); } catch { }
    renderTiles();
  }, { signal: ac.signal });
  const sortBox = el('span', 'home-sort', {}, sortSelect.element);
  const searchHost = el('div', 'search-box', { 'data-history': 'prjhome' }, el('input', '', { type: 'text', placeholder: t('Suchen'), spellcheck: 'false', 'aria-label': t('Projekte suchen'), ...NO_AUTOFILL }));
  const tagSelect = createUiMultiSelect(null, {
    cls: 'tool-select home-tags-select', attrs: { 'aria-label': t('Tags'), title: t('Tags'), 'data-action': 'tags' },
    summary: (vals, all) => (!vals.length ? t('Alle Tags') : vals.length === 1 ? all.find((o) => o.value === vals[0]).label : t('{n} gewählt', { n: String(vals.length) })),
    onChange: (vals) => {
      tagSel = new Set(vals);
      try { sessionStorage.setItem(TAGS_KEY, JSON.stringify(vals)); } catch { }
      renderTiles();
    },
  });
  const tagBox = el('span', 'home-sort home-tags', { hidden: '' }, tagSelect.element);
  const toolbar = el('div', 'cat-toolbar home-toolbar', {}, newBtn, importBtn, exportBtn, shareBtn, el('span', 'spacer'), tagBox, sortBox, searchHost, fileInput);
  [newBtn.dataset.fitPrio, importBtn.dataset.fitPrio, exportBtn.dataset.fitPrio, shareBtn.dataset.fitPrio] = ['3', '2', '1', '0'];
  const toolFit = createToolbarFit(toolbar);
  const search = createSearchBox(searchHost, { theme: 'startseite', fields: HOME_FIELDS, builder: false, named: false, onChange: (v, query) => { filter = query ?? compileQuery(v, HOME_FIELDS, HOME_OPTIONS); renderTiles(); } });
  const tiles = el('div', 'home-tiles', { role: 'listbox', 'aria-label': t('Projekte') });
  const empty = el('p', 'empty-hint home-empty');
  const archiveTiles = el('div', 'home-tiles home-archive-tiles', { role: 'listbox', 'aria-label': t('Archiv') });
  const archiveBox = el('section', 'home-archives', { hidden: '' }, el('h2', 'home-archive-title', { text: t('Archiv') }), archiveTiles);
  const root = el('div', 'project-home', {}, el('div', 'cat-top home-top', {}, toolbar), el('div', 'home-body', {}, tiles, empty, archiveBox));
  host.append(root);
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  root.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files ?? [])].filter(isKnxproj);
    if (!files.length) return;
    e.preventDefault();
    p.onImport?.(files);
  });

  let tagOffer = [];
  function syncTagFilter() {
    tagOffer = allTags(p.projects);
    tagBox.hidden = !tagOffer.length;
    const none = { value: NO_TAGS, label: t('Ohne Tags'), dividerAfter: true };
    tagSelect.setOptions(tagOffer.length ? [none, ...tagOffer.map((x) => ({ value: keyOf(x), label: x.text, title: x.color, color: x.color }))] : []);
    tagSelect.setValues([...tagSel]);
  }
  const tagMatch = (prj) => {
    const sel = new Set(tagSelect.values());
    if (!sel.size) return true;
    const tags = prj.tags ?? [];
    return tags.length ? tags.some((x) => sel.has(keyOf(x))) : sel.has(NO_TAGS);
  };

  const current = () => p.projects.find((x) => x.id === p.selected) ?? null;
  function syncExport() {
    const cur = current();
    exportBtn.disabled = !cur || !!cur.upgrading;
    exportBtn.title = cur ? t('Projekt „{name}“ als ETS-Projektdatei (.knxproj) exportieren', { name: cur.name }) : t('Zuerst ein Projekt wählen');
    shareBtn.hidden = !p.onShare;
    shareBtn.disabled = !cur || !!cur.upgrading;
    shareBtn.title = cur ? t('Ausgewählte Geräte von „{name}“ ohne Projektdaten teilen (z. B. für den Support)', { name: cur.name }) : t('Zuerst ein Projekt wählen');
  }

  function closeMenu() { menu?.close(); }

  function openMenu(x, y, fill) {
    closeMenu();
    const m = openTileMenu({ x, y, fill, signal: ac.signal });
    menu = m;
  }

  const UPGRADING_NOTE = N_('Das Schema des Projekts wird gerade angehoben – bitte warten.');
  const WRITE_ITEMS = new Set([N_('Umbenennen'), N_('Archivieren'), N_('Sperren'), N_('Passwort ändern …'), N_('Passwort entfernen …'), N_('Passwort festlegen …'), N_('Löschen')]);
  const projectMenu = (id, busy = false) => (rawItem) => {
    const why = { disabled: true, title: t('Das Projekt wird in einem anderen Fenster bearbeitet.') };
    const item = (icon, label, fn, tone = '', shortcut = '', opts = {}) => rawItem(icon, label, fn, tone, shortcut, busy && WRITE_ITEMS.has(label) ? { ...opts, ...why } : opts);
    if (p.projects.find((x) => x.id === id)?.upgrading) { rawItem('folder-open-outline', N_('Öffnen'), () => {}, '', '', { disabled: true, title: t(UPGRADING_NOTE) }); return; }
    if (p.projects.find((x) => x.id === id)?.damaged) {
      if (p.onSnapshots) item('history', N_('Sicherungen …'), () => p.onSnapshots(id));
      item('delete-outline', N_('Löschen'), () => p.onDelete?.(id), 'danger', 'delete');
      return;
    }
    if (p.projects.find((x) => x.id === id)?.archived) {
      if (p.onUnarchive) item('archive-arrow-up-outline', N_('Aus dem Archiv holen'), () => p.onUnarchive(id));
      item('upload', N_('Exportieren …'), () => p.onExport?.(id));
      item('delete-outline', N_('Löschen'), () => p.onDelete?.(id), 'danger', 'delete');
      return;
    }
    item('folder-open-outline', N_('Öffnen'), () => p.onOpen?.(id), '', 'open');
    const me = p.projects.find((x) => x.id === id);
    if (p.onUnlock && me?.encrypted && me.locked) item('lock-open-outline', N_('Entsperren …'), () => p.onUnlock(id));
    else if (p.onLock && me?.encrypted && !me.locked && !isOpen(me)) item('lock-outline', N_('Sperren'), () => p.onLock(id));
    if (p.onClose && me && isOpen(me)) item('close', N_('Schließen'), () => p.onClose(id));
    item('pencil-outline', N_('Umbenennen'), () => p.onRename?.(id), '', 'rename');
    if (p.onDuplicate) item('content-duplicate', N_('Duplizieren'), () => p.onDuplicate(id));
    item('upload', N_('Exportieren …'), () => p.onExport?.(id));
    if (p.onShare) item('share-variant-outline', N_('Teilen …'), () => p.onShare(id));
    if (p.onArchive) item('archive-arrow-down-outline', N_('Archivieren'), () => p.onArchive(id));
    if (p.onSnapshotCreate) item('content-save-outline', N_('Sicherung erstellen …'), () => p.onSnapshotCreate(id));
    if (p.onSnapshots) item('history', N_('Sicherungen …'), () => p.onSnapshots(id));
    const cur = p.projects.find((x) => x.id === id);
    if (p.onUpgradeSchema && Number.isInteger(cur?.etsSchema) && (upgradeTarget(cur.etsSchema) !== null || cur.productsBehind) && !cur.locked && !cur.archived) item('arrow-up-bold-circle-outline', N_('Schema anheben …'), () => p.onUpgradeSchema(id));
    if (p.onPassword) {
      if (p.projects.find((x) => x.id === id)?.encrypted) {
        item('lock-reset', N_('Passwort ändern …'), () => p.onPassword(id, 'change'));
        item('lock-open-variant-outline', N_('Passwort entfernen …'), () => p.onPassword(id, 'remove'));
      } else item('lock-plus-outline', N_('Passwort festlegen …'), () => p.onPassword(id, 'set'));
    }
    item('delete-outline', N_('Löschen'), () => p.onDelete?.(id), 'danger', 'delete');
  };

  function select(id) {
    p.selected = id;
    for (const x of [...tiles.children, ...archiveTiles.children]) {
      x.classList.toggle('is-selected', x.dataset.id === id);
      x.setAttribute('aria-selected', String(x.dataset.id === id));
    }
    syncExport();
    p.onSelect?.(id);
  }

  function tileImage(prj) {
    const box = el('div', 'tile-image is-placeholder', {}, el('span', 'tile-placeholder mdi mdi-home-city-outline'));
    const src = prj.cover && !prj.upgrading ? p.coverSrc?.(prj) : null;
    if (!src) return box;
    const img = el('img', 'tile-cover', { alt: '', draggable: 'false' });
    img.addEventListener('error', () => { img.remove(); box.classList.add('is-placeholder'); });
    img.addEventListener('load', () => { drawCover(box, img).catch(() => { }); });
    setImageSrc(img, src);
    box.classList.add('has-cover');
    box.classList.remove('is-placeholder');
    box.append(img);
    return box;
  }

  async function drawCover(box, img) {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return;
    const tile = box.closest('.project-tile') ?? box;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(parseFloat(getComputedStyle(tile).width) * dpr);
    const h = Math.round(parseFloat(getComputedStyle(box).height) * dpr);
    if (!(w > 0 && h > 0)) return;
    const key = `${img.currentSrc || img.src}|${w}x${h}`;
    let pixels = coverCache.get(key);
    if (!pixels) {
      const bmp = await createImageBitmap(img);
      try {
        const W = bmp.width, H = bmp.height;
        const strip = new OffscreenCanvas(W, 1);
        const g = strip.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingEnabled = false;
        const rows = new Map();
        const rowAt = (y) => {
          let r = rows.get(y);
          if (!r) {
            g.clearRect(0, 0, W, 1);
            g.drawImage(bmp, 0, y, W, 1, 0, 0, W, 1);
            r = g.getImageData(0, 0, W, 1).data;
            if (rows.size >= 4) rows.delete(rows.keys().next().value);
            rows.set(y, r);
          }
          return r;
        };
        pixels = new ImageData(scaleCover(W, H, rowAt, w, h), w, h);
      } finally { bmp.close(); }
      coverCache.set(key, pixels);
    }
    if (!img.isConnected) return;
    box.querySelector('canvas.tile-cover-pixels')?.remove();
    const canvas = el('canvas', 'tile-cover-pixels', { width: String(w), height: String(h), 'aria-hidden': 'true' });
    canvas.getContext('2d').putImageData(pixels, 0, 0);
    img.after(canvas);
    img.classList.add('is-replaced');
  }

  const isOpen = (prj) => !prj.locked && [...(p.open ?? [])].includes(prj.id);

  function schemaOf(prj) {
    const ets = etsClassOf(prj.etsSchema) || etsOfNamespace(prj.namespace);
    return ets ? schemaBadge(ets, Number.isInteger(prj.etsSchema) ? prj.etsSchema : schemaOfNamespace(prj.namespace)) : null;
  }

  function tileTip(prj) {
    const label = (list, v) => { const o = list.find((x) => x.value === v); return o ? t(o.label) : v; };
    const rows = [[t('Projektnummer'), prj.projectNumber], [t('Vertragsnummer'), prj.contractNumber],
      [t('Projekt-Typ'), prj.projectType && label(PROJECT_TYPES, prj.projectType)], [t('Status'), prj.status && label(COMPLETION_STATUS, prj.status)],
    ].filter(([, v]) => v);
    const note = clipDescription(commentPlain(prj.description));
    return { title: singleLine(prj.name), icon: 'mdi-home-city-outline', ...(rows.length && { rows }), ...(note && { note }) };
  }

  function tile(prj) {
    const cls = ['project-tile', prj.id === p.selected && 'is-selected', !prj.archived && isOpen(prj) && 'is-open', prj.archived && 'is-archived', prj.damaged && 'is-legacy', prj.upgrading && 'is-upgrading'].filter(Boolean).join(' ');
    const node = el('div', cls, { role: 'option', tabindex: '0', 'data-id': prj.id, 'data-touch-label': singleLine(prj.name), 'aria-selected': String(prj.id === p.selected) },
      tileImage(prj),
      el('div', 'tile-info', {},
        el('div', 'tile-line', {}, el('span', 'tile-name', { 'data-full': singleLine(prj.name), 'data-cut': '' }, highlight(singleLine(prj.name))),
          prj.archived ? el('span', 'tile-archive mdi mdi-archive-outline', { title: t('Im Archiv – nur ansehen') }) : null,
          prj.damaged ? el('span', 'tile-lock mdi mdi-alert-outline', { title: t(DAMAGED_NOTE) }) : null,
          prj.upgrading ? el('span', 'tile-lock mdi mdi-timer-sand', { title: t(UPGRADING_NOTE), 'aria-label': t(UPGRADING_NOTE) }) : null,
          prj.journalConflict ? el('span', 'tile-lock mdi mdi-alert-outline', { title: t(CONFLICT_NOTE, { file: prj.journalConflict }), 'aria-label': t(CONFLICT_NOTE, { file: prj.journalConflict }) }) : null,
          prj.encrypted ? el('span', `tile-lock mdi mdi-${prj.locked ? 'lock-outline' : 'lock-open-variant-outline'}`,
            { title: prj.locked ? t('Verschlüsselt – zum Öffnen ist das Projektpasswort nötig') : t('Verschlüsselt – geöffnet') }) : null,
          schemaOf(prj),
          el('span', 'tile-count', { title: t('{n} Gerät(e)', { n: String(prj.devices) }) }, deviceIconEl(), el('span', '', { text: String(prj.devices ?? 0) }))),
        tagBars(prj.tags),
        el('div', 'tile-dates', {},
          prj.upgrading ? el('div', 'tile-modified tile-upgrading-note', { text: t('Wird angehoben …') }) : prj.damaged ? el('div', 'tile-modified tile-legacy-note', { text: t(DAMAGED_NOTE) }) : prj.modified ? el('div', 'tile-modified', { text: t('Geändert: {date}', { date: fmtDate(prj.modified) }) }) : null,
          prj.journalConflict ? el('div', 'tile-modified tile-legacy-note tile-journal-note', { text: t(CONFLICT_SHORT), title: t(CONFLICT_NOTE, { file: prj.journalConflict }) }) : null)));
    setTip(node, () => tileTip(prj), { label: prj.name, at: 'mouse' });
    wireTile(node, {
      select: () => select(prj.id), open: () => p.onOpen?.(prj.id), menu: (x, y) => {
        openMenu(x, y, projectMenu(prj.id));
        if (!p.editBusy || prj.upgrading) return;
        const mine = menu;
        Promise.resolve().then(() => p.editBusy(prj.id)).then((v) => !!v, () => false).then((busy) => { if (busy && menu === mine && mine.element?.isConnected) openMenu(x, y, projectMenu(prj.id, true)); });
      },
      remove: prj.upgrading ? undefined : () => p.onDelete?.(prj.id), rename: prj.archived || prj.upgrading ? undefined : () => p.onRename?.(prj.id),
    });
    return node;
  }

  function highlight(text, cut = null) {
    const frag = document.createDocumentFragment();
    const ranges = filter.empty ? [] : filter.ranges('name', text);
    const part = (from, to) => {
      let i = from;
      for (const [a0, b0] of ranges) {
        const a = Math.max(a0, i);
        const b = Math.min(b0, to);
        if (a >= b) continue;
        frag.append(text.slice(i, a), el('mark', '', { text: text.slice(a, b) }));
        i = b;
      }
      frag.append(text.slice(i, to));
    };
    if (!cut) part(0, text.length);
    else { part(0, cut.a); frag.append(ELLIPSIS); part(cut.b, text.length); }
    return frag;
  }

  let measureCtx = null;
  function fitNames() {
    const jobs = [];
    for (const s of root.querySelectorAll('.tile-name')) {
      const avail = Math.floor(s.clientWidth) - 1;
      if (!(avail > 0)) continue;
      const cs = getComputedStyle(s);
      jobs.push({ s, avail, font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` });
    }
    if (!jobs.length) return;
    measureCtx ??= document.createElement('canvas').getContext?.('2d') ?? null;
    if (!measureCtx) return;
    for (const { s, avail, font } of jobs) {
      const full = s.dataset.full ?? '';
      const cut = fitMiddleRange(full, '', avail, (x) => { measureCtx.font = font; return measureCtx.measureText(x).width; });
      const key = cut ? `${cut.a}:${cut.b}` : '';
      if (s.dataset.cut === key) continue;
      s.dataset.cut = key;
      s.replaceChildren(highlight(full, cut));
      if (cut) s.title = full; else s.removeAttribute('title');
    }
  }
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitNames()) : null;
  watch?.observe(tiles);
  watch?.observe(archiveTiles);
  if (document.fonts?.ready && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (root.isConnected) fitNames(); });

  function sorted(list) {
    const byName = (a, b) => collatorFor(locale(), { numeric: true, sensitivity: 'base' }).compare(singleLine(a.name), singleLine(b.name));
    const stamp = { modified: (x) => time(x.modified), created: (x) => time(x.projectStart ?? x.created) };
    return [...list].sort((a, b) => (sort === 'name' ? 0 : stamp[sort](b) - stamp[sort](a)) || byName(a, b));
  }

  function renderEmpty(searched) {
    empty.textContent = searched ? t('Keine Projekte gefunden.') : t('Noch keine Projekte.');
    empty.dataset.state = searched ? 'search' : 'none';
  }

  function renderTiles() {
    syncTagFilter();
    const hit = sorted(p.projects.filter((x) => tagMatch(x) && (filter.empty || filter.match((k) => (k === 'name' ? x.name : commentPlain(x.description))))));
    const list = hit.filter((x) => !x.archived);
    const archived = hit.filter((x) => x.archived);
    tiles.replaceChildren(...list.map(tile));
    tiles.hidden = !list.length;
    empty.hidden = list.length > 0 || archived.length > 0;
    if (!empty.hidden) renderEmpty(p.projects.length > 0);
    archiveTiles.replaceChildren(...archived.map(tile));
    archiveBox.hidden = !archived.length;
    syncExport();
    fitNames();
  }
  renderTiles();

  return {
    element: root,
    update(next = {}) { p = { ...p, ...next }; renderTiles(); },
    destroy() {
      watch?.disconnect();
      closeMenu();
      coverCache.clear();
      ac.abort();
      toolFit.destroy();
      sortSelect.destroy();
      tagSelect.destroy();
      search.destroy();
      root.remove();
    },
  };
}
