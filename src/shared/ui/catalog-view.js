import { etsVersion, fmtBytes, singleLine, keepSpaces } from '../core/format.js';
import { compileQuery } from '../core/search-query.js';
import { CATALOG_SEARCH } from './catalog-search-fields.js';
import { historyThemeFields } from './project-search-fields.js';
import { createTableState, LOAD_DELAY_MS } from './loading-box.js';
import { createCatalogRebuildHint } from './catalog-rebuild-hint.js';
import { el, onDoubleClick } from './dom.js';
import { ask } from './dialog.js';
import { saveBlob } from './save-blob.js';
import { catalogInfo } from './catalog-details.js';
import { createImportDialog } from './import-dialog.js';
import { createSearchBox, searchDelayFor } from './search-box.js';
import { columnState, PIN_W } from './column-table.js';
import { highlightText, buildTableHead } from './catalog-table.js';
import { NATURAL, GERMAN } from './collator.js';

import { DRAG_TYPE, TREE_NAV_IDLE_MS } from './topology-tree.js';
import { scrollRowIntoView } from './table-keys.js';
import { createContextMenu } from './context-menu.js';
import { foldMenu, foldChanges, isFoldAction } from './fold-menu.js';
import { t, tn, locale } from './i18n.js';
import { createTableSelection } from './table-select.js';
import { registerRegionKeys } from './region-keys.js';
import { N_ } from '../core/i18n.js';
import { isUnreachable } from '../platform/api-client.js';
import { buildCatalogTree, pathUnder } from '../core/catalog-tree.js';
import { appName, fassungenOf, fassungSummary, displayManufacturerOf, makerSymbol, makerIconId, compareMakers } from '../core/meta.js';
import { etsClassOf } from '../core/schema-caps.js';
import { createOnlineCatalogDialog } from './online-catalog-dialog.js';
import { createToolbarFit } from './toolbar-fit.js';

const TOOL_PRIO = { 'catalog-open': 2, 'catalog-delete': 2, 'catalog-export': 1, 'catalog-online': 1, 'catalog-maker-icons': 0, 'catalog-wipe': 0 };

const COLUMNS = [
  { key: 'secure', title: N_('Sicherheit'), pinned: true, w: PIN_W },
  { key: 'manufacturer', title: N_('Hersteller'), w: 80 },
  { key: 'name', title: N_('Name'), w: 156 },
  { key: 'order', title: N_('Bestellnummer'), w: 132 },
  { key: 'medium', title: N_('Medientyp'), w: 70 },
  { key: 'appName', title: N_('Applikation'), w: 176 },
  { key: 'version', title: N_('Version'), w: 80 },
  { key: 'schema', title: N_('Schema'), w: 80 },
  { key: 'added', title: N_('Importiert'), w: 90 },
];

export const isProdFile = (f) => /\.(knxprod|vd4|vd5)$/i.test(f.name);
const BLOCKED = N_('Überschreiben abgebrochen: Ungespeicherte Änderungen konnten nicht gespeichert werden. Bitte erneut versuchen.');
const NOT_OVERWRITTEN = N_('Nicht überschrieben: Ungespeicherte Änderungen konnten nicht gespeichert werden.');

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '?');

function productList(pid, products, nameOf) {
  const names = [...new Set((products ?? []).map((it) => nameOf?.(pid, it) ?? it.name).filter(Boolean))];
  return names.length > 3 ? t('{namen} und {n} weitere', { namen: names.slice(0, 3).join(', '), n: names.length - 3 }) : names.join(', ');
}

const noApplication = (r) => !r.ok && r.reason === 'NO_APPLICATION';

function importRow(r, onForce, nameOf, want) {
  if (r.cancelled) return { state: 'cancelled', text: t('Abgebrochen – nicht importiert') };
  if (r.ok) {
    const e = r.entry ?? {};
    const name = e.items?.[0]?.name ?? (e.apps?.[0] && appName(e.apps[0], want)) ?? e.file ?? r.file;
    const shown = (e.items?.length ?? 0) > 1 ? t('{name} + {n} weitere', { name, n: e.items.length - 1 }) : name;
    const apps = tn(e.apps?.length ?? 0, '1 Applikation', '{n} Applikationen');
    const params = { name: shown, apps };
    const text = r.isNew && !r.replaced?.length ? t('Importiert: {name} ({apps})', params) : t('Überschrieben: {name} ({apps})', params);
    const warnings = (r.report?.warnings ?? []).map((w) => w.message).join(' ');
    return { state: 'ok', text: warnings ? `${text} – ${warnings}` : text };
  }
  if (r.conflict) {
    const old = r.conflict.entries ?? [];
    const when = old.map((x) => fmtDate(x.added)).join(', ');
    if (r.conflict.identical) {
      return { state: 'same', text: when ? t('Übersprungen – bereits identisch vorhanden ({wann})', { wann: when }) : t('Übersprungen – bereits identisch vorhanden') };
    }
    const where = old.map((x) => {
      const prods = productList(x.id, x.products, nameOf) || [...new Set((x.apps ?? []).map((a) => appName(a, want)))].join(', ');
      const params = { produkte: prods, datei: x.file, datum: fmtDate(x.added) };
      return prods ? t('{produkte}, im Katalog aus „{datei}“ vom {datum}', params) : t('im Katalog aus „{datei}“ vom {datum}', params);
    }).join('; ');
    return {
      state: 'conflict',
      text: t('Gleiche Version, anderer Inhalt (z. B. weitere Sprachen/Texte) – {wo}', { wo: where }),
      action: onForce && { label: t('Trotzdem importieren'), onClick: onForce },
    };
  }
  if (r.superseded) {
    const by = r.superseded.entries ?? [];
    const list = by.map((x) => t('„{datei}“ ersetzt ({datum})', { datei: x.file, datum: fmtDate(x.added) })).join(', ');
    return { state: 'same', text: t('Übersprungen – bereits durch {liste}', { liste: list }) };
  }
  if (noApplication(r)) {
    const list = (r.products ?? []).length > 4 ? `${r.products.slice(0, 4).join(', ')} …` : (r.products ?? []).join(', ');
    return {
      state: 'skipped',
      text: list ? t('Übersprungen – nur Produkte ohne Applikationsprogramm ({liste})', { liste: list }) : t('Übersprungen – nur Produkte ohne Applikationsprogramm'),
    };
  }
  return { state: 'error', text: t('Fehler: {fehler}', { fehler: r.error ?? t('unbekannt') }) };
}

const isError = (x) => !x.ok && !x.conflict && !x.superseded && !noApplication(x);

function importSummary(res, { overwrite = false } = {}) {
  const ok = res.filter((x) => x.ok);
  const bad = res.filter(isError);
  const identical = res.filter((x) => x.conflict?.identical).length;
  const superseded = res.filter((x) => x.superseded).length;
  const noApp = res.filter(noApplication).length;
  const changed = res.filter((x) => x.conflict && !x.conflict.identical).length;
  const neu = ok.filter((x) => x.isNew && !x.replaced?.length).length;
  const over = ok.length - neu;
  const parts = [];
  if (neu) parts.push(t('{n} neu importiert', { n: neu }));
  if (over || overwrite) parts.push(t('{n} überschrieben', { n: over }));
  const why = [[identical, t('bereits identisch vorhanden')], [superseded, t('bereits durch andere Datei ersetzt')], [noApp, t('ohne Applikationsprogramm')]]
    .filter(([n]) => n);
  const skipped = why.reduce((s, [n]) => s + n, 0);
  if (skipped) {
    const reasons = why.length === 1 ? why[0][1] : why.map(([n, reason]) => `${n} ${reason}`).join(', ');
    parts.push(t('{n} übersprungen ({gruende})', { n: skipped, gruende: reasons }));
  }
  if (changed) parts.push(t('{n} nicht importiert (andere Datei derselben Version vorhanden)', { n: changed }));
  const short = [...parts, ...(bad.length ? [t('{n} mit Fehler', { n: bad.length })] : [])].join(' · ') || t('Nichts importiert');
  if (bad.length) parts.push(t('Fehler: {fehler}', { fehler: bad.map((x) => `${x.file} (${x.error})`).join(', ') }));
  return { status: parts.join(' · ') || t('Nichts importiert'), short };
}

export { saveBlob };

export function createCatalogView(host, props) {
  const C = {
    products: [],
    rows: [],
    filter: '',
    node: 'all',
    expanded: new Set(),
    collapsedGroups: new Set(),
    sort: { key: 'version', dir: -1 },
  };
  const q = (sel) => host.querySelector(sel);
  let mute = false;
  const quietly = (f) => { mute = true; try { f(); } finally { mute = false; } };
  const rowOfKey = (key) => C.rows.find((x) => x.key === key);
  const sel = createTableSelection(q('#catalog-list'), {
    attr: 'data-key', rowSel: 'tbody tr.data-row',
    onChange: ({ source }) => { if (mute || source === 'prune') return; updateButtons(); props.onSelect?.(); },
    onOpen: (key) => { const r = rowOfKey(key); if (r) open(r); },
    onContextMenu: (key, e) => { e.preventDefault(); const r = rowOfKey(key); if (r) openMenu(r, e); },
    keyHandlers: {
      onOpen: (tr) => { const r = rowOfKey(tr.dataset.key); if (r) open(r); },
      onDelete: () => { removeSelected(); },
    },
  });
  const treeEl = q('#catalog-tree');
  const ac = new AbortController();
  let listSig = null;
  let loadRun = null;
  const loadState = createTableState({ delay: LOAD_DELAY_MS });
  let everLoaded = false;
  let firstLoading = false;
  let loadFailed = false;
  q('#catalog-empty')?.before(loadState.node);
  const rebuildHint = typeof props.api?.about === 'function'
    ? createCatalogRebuildHint({
      status: async () => (await props.api.about({ background: true }))?.catalogRebuild ?? null,
      onDone: () => { load().then(() => { render(); props.onSelect?.(); }, () => {}); },
    })
    : null;
  if (rebuildHint) q('#catalog-searchbox')?.before(rebuildHint.node);
  let loadGen = 0;
  let rowsGen = 0;
  let columns = null;
  const imp = { busy: false, dlg: null };
  let exporting = false;
  const menu = createContextMenu();

  const compiled = { kind: '', text: null, query: null };
  const queryOf = (kind) => {
    if (compiled.kind !== kind || compiled.text !== C.filter) {
      Object.assign(compiled, { kind, text: C.filter, query: compileQuery(C.filter, CATALOG_SEARCH[kind].fields) });
    }
    return compiled.query;
  };
  const toolbar = q('.cat-toolbar');
  for (const [id, prio] of Object.entries(TOOL_PRIO)) { const b = q(`#${id}`); if (b) b.dataset.fitPrio = String(prio); }
  const importLabel = q('#catalog-import')?.closest('.tool-btn');
  if (importLabel) importLabel.dataset.fitPrio = '3';
  const toolFit = toolbar ? createToolbarFit(toolbar, { wrap: true }) : null;
  const search = createSearchBox(q('#catalog-searchbox'), { theme: 'kataloge', themeWide: true, themeFields: historyThemeFields('kataloge', CATALOG_SEARCH.products.fields), fields: CATALOG_SEARCH.products.fields, delay: () => searchDelayFor(C.rows.length), onChange: (v) => { C.filter = v; renderTree(); renderList(); } });
  q('#catalog-import').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; }, { signal: ac.signal });
  let online = null;
  q('#catalog-online')?.addEventListener('click', () => {
    if (online) return;
    const dlg = createOnlineCatalogDialog(document.body, {
      api: props.api, openknx: !!props.openknxCatalog, productSearch: !!props.openknxCatalog && !!props.productSearch?.(), lang: () => props.lang?.(), importFiles: (files) => importFiles(files),
      catalogList: () => props.api.catalog.list(), onClose: () => { if (online === dlg) online = null; },
    });
    online = dlg;
  }, { signal: ac.signal });
  const makerBtn = q('#catalog-maker-icons');
  const syncMakerButton = () => { if (makerBtn) makerBtn.hidden = !props.makerIcons?.(); };
  makerBtn?.addEventListener('click', async () => {
    const icons = props.makerIcons?.();
    if (!icons || makerBtn.disabled) return;
    makerBtn.disabled = true;
    props.onStatus(t('Herstellericons werden geladen …'), false);
    try {
      const r = await icons.sync();
      const n = r.added + r.changed;
      props.onStatus(n ? tn(n, '1 Herstellericon geladen', '{n} Herstellericons geladen') : t('Herstellericons sind aktuell ({total} geprüft)', { total: r.total }), 'note');
      renderTree();
    } catch (e) {
      props.onStatus(t('Herstellericons laden fehlgeschlagen: {error}', { error: e?.message ?? String(e) }), isUnreachable(e) ? e : true);
    } finally {
      makerBtn.disabled = false;
      syncMakerButton();
    }
  }, { signal: ac.signal });
  q('#catalog-open').addEventListener('click', () => { const r = selectedRow(); if (r) open(r); }, { signal: ac.signal });
  q('#catalog-delete').addEventListener('click', () => removeSelected(), { signal: ac.signal });
  q('#catalog-export')?.addEventListener('click', () => exportSelected(), { signal: ac.signal });

  function load() {
    const gen = ++loadGen;
    if (!everLoaded) { firstLoading = true; loadFailed = false; loadState.sync({ loading: true }); q('#catalog-empty').hidden = true; }
    loadRun = loadRows(gen);
    const settle = (failed) => { if (gen !== loadGen || !firstLoading) return; firstLoading = false; loadFailed = failed === true; loadState.sync({ loading: false }); if (!loadFailed) rebuildHint?.check(); };
    loadRun.then(() => settle(false), () => settle(true));
    return loadRun;
  }

  async function loadRows(gen) {
    let products;
    try { products = await props.api.catalog.list(); } catch (e) { if (gen !== loadGen) return loadRun; throw e; }
    if (gen !== loadGen) return loadRun;
    try { await props.makerIcons?.()?.load(); } catch { }
    if (gen !== loadGen) return loadRun;
    C.products = products;
    everLoaded = true;
    syncMakerButton();
    const want = props.lang?.();
    C.rows = [];
    rowsGen++;
    const fassungen = new Map(C.products.map((p) => [p.id, fassungenOf(C.products, p)]));
    for (const p of C.products) {
      const items = p.items?.length ? p.items : [{ id: p.id, name: (p.apps[0] && appName(p.apps[0], want)) || p.file, sectionPath: [], product: {}, appId: p.apps[0]?.id, medium: [] }];
      for (const it of items) {
        const app = p.apps.find((a) => a.id === it.appId) ?? null;
        const manufacturer = displayManufacturerOf(p, app) ?? '?';
        C.rows.push({
          key: `${p.id}:${it.id}`, p, it, app,
          manufacturer, name: it.name, order: it.product?.orderNumber ?? '',
          medium: (it.medium ?? []).join(','), appName: app ? appName(app, want) : '',
          version: app ? etsVersion(app.version) : '', versionNum: Number(app?.version ?? 0),
          added: p.added, secure: app?.secure ? 'Secure' : '', path: [manufacturer, ...(it.sectionPath ?? [])],
          fassungen: fassungen.get(p.id), schema: fassungSummary(fassungen.get(p.id)).text,
        });
      }
    }
    sel.prune(C.rows.map((r) => r.key));
    return C.products;
  }

  function productEntry(id) { return C.products.find((p) => p.id === id); }
  function nodePath() {
    const out = [];
    let n = buildTree();
    while (n && n.key !== C.node) {
      n = n.kids.find((c) => C.node === c.key || C.node.startsWith(`${c.key}/`));
      if (n) out.push(n.title);
    }
    return n ? out : [];
  }

  function render() {
    renderTree();
    renderList();
  }

  const selectedRow = () => rowOfKey(sel.active());
  const lockOf = (r) => { const l = props.lock?.(r.p, { fassungen: r.fassungen, item: r.it }); return l?.disabled ? l : null; };
  const open = (r) => (r.app ? props.onOpen(r.p.id, r.app.id)
    : props.onStatus(t('„{name}“ hat kein Applikationsprogramm – keine Parameter und keine Kommunikationsobjekte.', { name: r.name }), 'hint'));
  const shownName = (pid, it) => C.rows.find((x) => x.key === `${pid}:${it.id}`)?.name;

  async function removeSelected() {
    const rows = C.rows.filter((x) => sel.has(x.key));
    if (!rows.length) return;
    const files = [...new Map(rows.map((x) => [x.p.id, x.p])).values()];
    const extra = files.reduce((n, p) => n + C.rows.filter((x) => x.p.id === p.id && !sel.has(x.key)).length, 0);
    const list = files.slice(0, 15).map((p) => `• ${p.file}`).join('\n') + (files.length > 15 ? `\n${t('… und {n} weitere', { n: files.length - 15 })}` : '');
    const text = (files.length === 1 ? t('„{datei}“ endgültig aus dem Katalog entfernen?', { datei: files[0].file })
      : `${t('{n} Dateien endgültig aus dem Katalog entfernen?', { n: files.length })}\n\n${list}`)
      + (extra ? `\n\n${t('Die Dateien enthalten {n} weitere Produkte, die ebenfalls entfernt werden.', { n: extra })}` : '');
    if (!(await ask(text, { title: t('Aus dem Katalog entfernen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] }))) return;
    const removed = [];
    for (const p of files) {
      props.onStatus(t('Entferne {i} von {n} …', { i: removed.length + 1, n: files.length }));
      try { if (await props.api.catalog.remove(p.id)) removed.push(p.id); } catch { }
    }
    const done = removed.length;
    quietly(() => sel.clear());
    const loadError = await reloadSafe();
    if (removed.length) props.onRemoved?.(removed);
    render();
    if (loadError) return;
    props.onStatus(files.length === 1 && done === 1 ? t('{datei} entfernt.', { datei: files[0].file })
      : t('{i} von {n} Dateien entfernt.', { i: done, n: files.length }), done < files.length);
  }

  async function reloadSafe() {
    try { await load(); return false; } catch (e) {
      props.onStatus(t('Der Katalog konnte nicht neu geladen werden: {error}', { error: e?.message ?? String(e) }), true);
      return true;
    }
  }

  function selectedFiles() {
    return [...new Map(C.rows.filter((x) => sel.has(x.key)).map((x) => [x.p.id, x.p])).values()];
  }

  async function exportSelected() {
    const files = selectedFiles();
    if (!files.length || exporting) return;
    exporting = true;
    updateButtons();
    const bad = [];
    try {
      for (const [n, p] of files.entries()) {
        props.onStatus(files.length > 1 ? t('Exportiere {i} von {n} …', { i: n + 1, n: files.length }) : t('Exportiere {datei} …', { datei: p.file }));
        try {
          const { blob, name } = await props.api.catalog.file(p.id);
          saveBlob(blob, name || p.file);
          if (n < files.length - 1) await new Promise((r) => setTimeout(r, 250));
        } catch (e) {
          bad.push(`${p.file} (${e.message})`);
        }
      }
    } finally {
      exporting = false;
      updateButtons();
    }
    const ok = files.length - bad.length;
    if (!bad.length) props.onStatus(files.length === 1 ? t('{datei} exportiert.', { datei: files[0].file }) : t('{n} Dateien exportiert.', { n: ok }));
    else props.onStatus(t('{i} von {n} Dateien exportiert · Fehler: {fehler}', { i: ok, n: files.length, fehler: bad.join(', ') }), true);
  }

  async function importFiles(all, overwrite = false) {
    const files = all.filter(isProdFile);
    if (!files.length) { props.onStatus(t('Nur .knxprod-, .vd4- und .vd5-Dateien können importiert werden.'), true); return; }
    if (imp.busy) { props.onStatus(t('Es läuft bereits ein Import – bitte warten, bis er abgeschlossen ist.'), true); return; }
    imp.busy = true;
    imp.dlg?.destroy();
    const abort = new AbortController();
    const dlg = createImportDialog(document.body, {
      files: all.map((f) => ({ name: f.name, size: f.size })),
      onCancel: () => abort.abort(),
      onClose: () => { if (imp.dlg === dlg) imp.dlg = null; },
    });
    imp.dlg = dlg;
    const run = { dlg, abort, res: new Map(), cancelled: 0, overwrite, blocked: false, error: '' };
    all.forEach((f, i) => { if (!isProdFile(f)) dlg.set(i, { state: 'skipped', text: t('Übersprungen – keine .knxprod-, .vd4- oder .vd5-Datei') }); });
    const jobs = all.map((f, i) => ({ i, f })).filter((x) => isProdFile(x.f));
    props.onStatus(overwrite ? t('Überschreibe {n} Datei(en) …', { n: jobs.length }) : t('Importiere {n} Datei(en) …', { n: jobs.length }));
    try {
      if (!overwrite || (await flushBeforeOverwrite(run, jobs.filter((x) => isProdFile(x.f))))) {
        for (const { i, f } of jobs) {
          if (dlg.cancelled) { dlg.set(i, { state: 'cancelled', text: t('Abgebrochen – nicht importiert') }); run.cancelled++; continue; }
          const r = await sendOne(run, i, f, overwrite);
          if (r.cancelled) run.cancelled++; else run.res.set(i, r);
        }
        await afterImport([...run.res.values()]);
      }
    } catch (e) {
      console.error(e);
      run.error = t('Import unterbrochen: {fehler}', { fehler: e.message });
    } finally {
      imp.busy = false;
    }
    finishImport(run);
  }

  async function sendOne(run, i, f, overwrite) {
    const { dlg } = run;
    dlg.set(i, { state: 'running' });
    let r;
    try {
      [r] = await props.api.catalog.import([f], {
        overwrite,
        onProgress: (p) => dlg.set(i, { state: 'running', progress: p }),
        onStatus: (st) => {
          if (st?.files) dlg.update({ cancelNote: t('Die laufende Prüfung wird beendet, bereits importierte Dateien bleiben im Katalog.') });
          const fs = st?.files?.[0];
          if (fs?.state !== 'checking' || r) return;
          const sg = fs.stage;
          dlg.set(i, sg?.total > 0
            ? { state: 'running', share: 0.5 + 0.5 * Math.min(1, sg.step / sg.total), text: t('Wird geprüft … (Stufe {x} von {y})', { x: Math.min(sg.step + 1, sg.total), y: sg.total }) }
            : { state: 'running', share: 0.5, text: t('Wird geprüft …') });
        },
        signal: run.abort?.signal,
      });
    } catch (e) {
      r = { ok: false, file: f.name, error: t('Server nicht erreichbar ({fehler})', { fehler: e.message }) };
    }
    r ??= { ok: false, file: f.name, error: t('Keine Antwort') };
    dlg.set(i, importRow(r, () => forceOne(run, i, f), shownName, props.lang?.()));
    return r;
  }

  async function forceOne(run, i, f) {
    if (imp.busy) { props.onStatus(t('Es läuft bereits ein Import – bitte warten, bis er abgeschlossen ist.'), true); return; }
    imp.busy = true;
    run.dlg.setBusy(true);
    run.blocked = false;
    run.error = '';
    try {
      if (await flushBeforeOverwrite(run, [{ i, f }])) {
        const r = await sendOne(run, i, f, true);
        run.res.set(i, r);
        await afterImport([r]);
      }
    } catch (e) {
      console.error(e);
      run.error = t('Import unterbrochen: {fehler}', { fehler: e.message });
    } finally {
      imp.busy = false;
      run.dlg.setBusy(false);
    }
    finishImport(run);
  }

  async function flushBeforeOverwrite(run, jobs) {
    if ((await props.onBeforeOverwrite?.()) !== false) return true;
    run.blocked = true;
    for (const { i, f } of jobs) {
      const r = run.res.get(i);
      if (r?.conflict) run.dlg.set(i, { ...importRow(r, () => forceOne(run, i, f), shownName, props.lang?.()), text: t(NOT_OVERWRITTEN) });
      else run.dlg.set(i, { state: 'error', text: t(NOT_OVERWRITTEN) });
    }
    props.onStatus(t(BLOCKED), true);
    return false;
  }

  function finishImport(run) {
    const res = [...run.res.values()];
    const sum = importSummary(res, { overwrite: run.overwrite });
    const ok = res.filter((x) => x.ok).length;
    const bad = res.filter(isError).length;
    const more = run.cancelled ? ` · ${t('{n} abgebrochen', { n: run.cancelled })}` : '';
    if (run.error) props.onStatus(run.error, true);
    else if (!run.blocked) props.onStatus(sum.status + more, bad && !ok);
    const head = `${run.error ? `${run.error}.` : run.blocked ? t(BLOCKED) : run.cancelled ? t('Import abgebrochen.') : t('Import abgeschlossen.')} `;
    run.dlg.finish(head + (res.length ? sum.short : '') + more);
  }

  async function afterImport(res) {
    if (!res.length) return;
    let loadError = null;
    try { await load(); } catch (e) { loadError = e; }
    const replaced = res.filter((x) => x.ok).flatMap((x) => x.replaced ?? []);
    if (replaced.length) props.onReplaced?.(replaced);
    if (loadError) throw loadError;
    const other = res.find((x) => x.conflict || x.superseded);
    const selId = res.find((x) => x.ok)?.entry?.id ?? (other?.conflict ?? other?.superseded)?.entries?.[0]?.id;
    const first = selId && C.rows.find((row) => row.p.id === selId);
    if (first) { quietly(() => sel.only(first.key)); C.node = 'all'; C.collapsedGroups.delete(first.manufacturer); }
    render();
    { const r = q('#catalog-list tr.selected'); if (r) scrollRowIntoView(r); }
  }

  const matches = (r) => {
    const query = queryOf('products');
    return query.empty || query.match((k) => CATALOG_SEARCH.products.get(r, k));
  };

  function buildTree() {
    const keep = C.node === 'all' ? '' : C.node.slice('all/'.length);
    const rows = C.rows.filter((row) => matches(row) || (keep && pathUnder(row.path, keep)));
    const extra = (props.extra?.()?.paths ?? []).filter((p) => queryOf('products').empty || (keep && pathUnder(p, keep)));
    return { key: 'all', title: t('Hersteller'), ...buildCatalogTree(rows.map((row) => row.path), undefined, extra) };
  }
  const fullTree = () => buildCatalogTree(C.rows.map((row) => row.path), undefined, props.extra?.()?.paths ?? []);
  const keysOf = (root) => { const out = new Set(['all']); (function walk(kids) { for (const k of kids) { out.add(k.key); walk(k.kids); } })(root.kids); return out; };
  const nearest = (keys, key) => { let k = key ?? 'all'; while (k !== 'all' && !keys.has(k)) { const i = k.lastIndexOf('/'); k = i < 0 ? 'all' : k.slice(0, i); } return k; };
  const adoptInto = (keys, st, cur) => ({
    node: st.node != null ? nearest(keys, st.node) : cur,
    expanded: st.expanded ? new Set([...st.expanded].filter((k) => keys.has(k))) : null,
  });

  function treeIcon(title, depth, makerIds) {
    const sym = depth === 0 ? makerSymbol(title) : null;
    if (sym?.image) return el('span', `cat-tree-icon maker-icon maker-icon-${sym.image}`);
    const id = depth === 0 && !sym ? makerIds?.get(title) : null;
    const icons = props.makerIcons?.();
    if (id && icons?.has(id)) return icons.node(id, 'cat-tree-icon');
    return el('span', `cat-tree-icon mdi ${sym?.icon ? 'mdi-' + sym.icon : depth === 0 ? 'mdi-domain' : 'mdi-folder-outline'}`);
  }

  function createTreeView(el0, tv) {
  const rowId = (i) => `${el0.id || tv.idPrefix || 'cat-tree'}-n${i}`;
  let treeRows = [];
  let treePend = null;
  el0.tabIndex = 0;
  el0.setAttribute('aria-label', t('Katalog'));
  const stopPend = () => { if (treePend) clearTimeout(treePend.timer); treePend = null; };
  const treeMark = () => treePend?.key ?? tv.node();
  function pickNode(key) {
    stopPend();
    tv.setNode(key);
    renderTree();
    tv.onPick?.(key);
  }
  const treeFoldables = () => {
    const out = [];
    const walk = (nodes, path) => { for (const n of nodes) { const here = [...path, n.key]; if (n.kids.length) out.push({ key: n.key, path: here, open: tv.expanded.has(n.key) }); walk(n.kids, here); } };
    walk(tv.build().kids, []);
    return out;
  };
  function openTreeMenu(key, path, e) {
    e.preventDefault();
    const items = foldMenu(treeFoldables(), key, path);
    if (!items.length) return;
    menu.open(items, e.clientX, e.clientY, (action) => {
      if (!isFoldAction(action)) return;
      const all = treeFoldables();
      for (const k of foldChanges(all, action, key, path)) { if (tv.expanded.has(k)) tv.expanded.delete(k); else tv.expanded.add(k); }
      renderTree();
    }, { target: e.target });
  }
  const toggleNode = (key, open) => { if (open) tv.expanded.delete(key); else tv.expanded.add(key); renderTree(); };
  const markNode = (key) => {
    if (key === treeMark()) return;
    if (treePend) clearTimeout(treePend.timer);
    treePend = { key, timer: setTimeout(() => { if (treePend?.key === key) pickNode(key); }, TREE_NAV_IDLE_MS) };
    renderTree();
  };
  registerRegionKeys(el0, { target: () => el0, handles: (n) => el0.contains(n), selected: () => treeMark() != null, signal: tv.signal });
  el0.addEventListener('keydown', (e) => {
    if (e.target !== el0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !treeRows.length) return;
    const i = treeRows.findIndex((r) => r.key === treeMark());
    const cur = treeRows[i];
    const go = (j) => { const r = treeRows[Math.max(0, Math.min(treeRows.length - 1, j))]; if (r) markNode(r.key); };
    switch (e.key) {
      case 'ArrowDown': go(i + 1); break;
      case 'ArrowUp': go(i < 0 ? 0 : i - 1); break;
      case 'Home': go(0); break;
      case 'End': go(treeRows.length - 1); break;
      case 'ArrowRight':
        if (cur?.kids && !cur.open) toggleNode(cur.key, false);
        else if (cur?.kids) go(i + 1);
        break;
      case 'ArrowLeft':
        if (cur?.kids && cur.open) toggleNode(cur.key, true);
        else if (cur?.parent != null) markNode(cur.parent);
        break;
      case ' ': if (cur) pickNode(cur.key); break;
      case 'Enter':
        if (!cur) break;
        pickNode(cur.key);
        if (cur.kids) toggleNode(cur.key, cur.open);
        break;
      default: return;
    }
    e.preventDefault();
  }, { signal: tv.signal });

  function renderTree() {
    const root = tv.build();
    const tree = el0;
    const mark = treeMark();
    treeRows = [];
    const makerIds = tv.makerIds();
    const reg = (row, key, level, info = {}) => {
      row.id = rowId(treeRows.length);
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(level));
      row.setAttribute('aria-selected', String(mark === key));
      if (info.kids) row.setAttribute('aria-expanded', String(info.open));
      treeRows.push({ key, row, kids: !!info.kids, open: !!info.open, parent: info.parent ?? null });
    };
    const head = el('div', 'cat-tree-head' + (mark === 'all' ? ' selected' : ''), {},
      el('span', 'mdi mdi-format-list-bulleted-square'), el('span', '', { text: root.title }));
    head.addEventListener('click', () => pickNode('all'));
    head.addEventListener('contextmenu', (e) => openTreeMenu('all', ['all'], e));
    reg(head, 'all', 1);

    const list = (nodes, depth, parent, pathKeys = []) => {
      const ul = el('ul', 'cat-tree-list', { role: 'none' });
      for (const n of nodes) {
        const kids = n.kids;
        const isOpen = tv.expanded.has(n.key);
        const row = el('div', 'cat-tree-item' + (mark === n.key ? ' selected' : ''), { style: `padding-left:${4 + depth * 16}px`, title: tv.counts === false ? keepSpaces(n.title) : `${keepSpaces(n.title)} (${n.count})` },
          el('span', 'cat-tree-chevron mdi ' + (kids.length ? (isOpen ? 'mdi-chevron-down' : 'mdi-chevron-right') : '')),
          treeIcon(n.title, depth, makerIds),
          el('span', 'cat-tree-label', { text: singleLine(n.title) }));
        reg(row, n.key, depth + 1, { kids: kids.length > 0, open: isOpen, parent });
        row.querySelector('.cat-tree-chevron').addEventListener('click', (e) => {
          e.stopPropagation();
          toggleNode(n.key, isOpen);
        });
        row.addEventListener('click', () => pickNode(n.key));
        row.addEventListener('contextmenu', (e) => openTreeMenu(n.key, [...pathKeys, n.key], e));
        onDoubleClick(row, () => toggleNode(n.key, isOpen));
        const li = el('li', '', { role: 'none' }, row);
        if (kids.length && isOpen) li.append(list(kids, depth + 1, n.key, [...pathKeys, n.key]));
        ul.append(li);
      }
      return ul;
    };
    const nodes = list(root.kids, 0, null);
    tree.replaceChildren(head, nodes);
    const markRow = treeRows.find((r) => r.key === mark)?.row;
    if (markRow) { tree.setAttribute('aria-activedescendant', markRow.id); if (treePend) scrollRowIntoView(markRow); } else tree.removeAttribute('aria-activedescendant');
  }
    return { render: renderTree, stop: stopPend };
  }

  const globalMakerIds = () => new Map([...(props.extra?.()?.makerIds ?? []), ...C.rows.map((r) => [r.manufacturer, makerIconId(r.p.manufacturerId)])]);
  const gTree = createTreeView(treeEl, {
    build: buildTree, node: () => C.node, setNode: (k) => { C.node = k; }, expanded: C.expanded, signal: ac.signal,
    makerIds: () => globalMakerIds(),
    onPick: () => { renderList(); props.onNode?.(); },
  });
  const renderTree = () => gTree.render();

  function visibleRows() {
    const prefix = C.node === 'all' ? null : C.node.slice('all/'.length);
    const k = C.sort.key === 'version' ? 'versionNum' : C.sort.key;
    return C.rows.filter((r) => {
      if (prefix && !pathUnder(r.path, prefix)) return false;
      return matches(r);
    }).sort((a, b) => {
      const va = a[k] ?? '';
      const vb = b[k] ?? '';
      const c = typeof va === 'number' ? va - vb : NATURAL.compare(String(va), String(vb));
      return (c || GERMAN.compare(a.name, b.name)) * C.sort.dir;
    });
  }

  function schemaTip(r) {
    const { schemas, derived } = fassungSummary(r.fassungen);
    if (!schemas.length) return t('Schema unbekannt');
    const item = (n) => (derived[n] ? t('{n} ({ets}, umgewandelt aus Schema {von})', { n, ets: etsClassOf(n), von: derived[n] }) : t('{n} ({ets})', { n, ets: etsClassOf(n) }));
    const list = new Intl.ListFormat(locale(), { style: 'long', type: 'conjunction' }).format(schemas.map(item));
    return t('Vorhanden als Schema {liste}', { liste: list });
  }

  function highlight(text, kind, column) {
    return highlightText(text, { query: queryOf(kind), field: CATALOG_SEARCH[kind].columns[column], sep: CATALOG_SEARCH[kind].lists?.[column] });
  }

  function renderList() {
    const rows = visibleRows();
    const list = q('#catalog-list');
    const filtered = !queryOf('products').empty;
    q('#catalog-count').textContent = C.rows.length ? t('{n} von {gesamt} Produkten', { n: rows.length, gesamt: C.rows.length }) : '';
    q('#catalog-empty').hidden = C.rows.length > 0 || firstLoading || (loadFailed && !everLoaded);
    loadState.sync({ loading: firstLoading && !C.rows.length });
    list.hidden = !C.rows.length;
    if (!C.rows.length) { columns?.destroy(); columns = null; listSig = null; list.replaceChildren(); updateButtons(); props.onSelect?.(); return; }

    const st = columnState('openknx.cols.catalog', COLUMNS);
    const sig = JSON.stringify([rowsGen, C.node, C.filter, C.sort, [...C.collapsedGroups].sort(), st.order, [...st.hidden], st.widths,
      locale(), !!props.draggable, C.rows.filter(lockOf).map((r) => r.key)]);
    if (sig === listSig && list.firstElementChild?.classList.contains('cat-table')) {
      sel.sync();
      updateButtons();
      props.onSelect?.();
      return;
    }
    columns?.destroy();
    columns = null;
    listSig = null;
    const table = el('table', 'cat-table' + (filtered ? ' is-filtered' : ''));
    const allCols = COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = [...allCols.filter((c) => c.pinned), ...st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k))];
    const { columns: wired } = buildTableHead(table, {
      cols, allCols, st, onChange: renderList,
      makeTh: (c) => {
        const th = el('th', `${C.sort.key === c.key ? 'sorted' : ''}${c.pinned ? ' pin' : ''}`.trim(), { title: c.pinned ? c.title : t('Nach {spalte} sortieren', { spalte: c.title }), 'data-key': c.key, ...(c.pinned && { 'aria-label': c.title }) },
          c.pinned ? el('span', 'mdi mdi-shield-lock', { 'aria-hidden': 'true' }) : el('span', '', { text: c.title }),
          C.sort.key === c.key && !c.pinned ? el('span', `sort-arrow mdi mdi-menu-${C.sort.dir > 0 ? 'up' : 'down'}`) : null);
        th.addEventListener('click', () => {
          C.sort = { key: c.key, dir: C.sort.key === c.key ? -C.sort.dir : 1 };
          renderList();
        });
        return th;
      },
    });
    columns = wired;

    const groups = new Map();
    for (const r of rows) {
      if (!groups.has(r.manufacturer)) groups.set(r.manufacturer, []);
      groups.get(r.manufacturer).push(r);
    }
    const tb = el('tbody');
    for (const [name, list] of [...groups].sort((a, b) => compareMakers(a[0], b[0]))) {
      const collapsed = C.collapsedGroups.has(name);
      const g = el('tr', 'group-row', {}, el('td', '', { colspan: cols.length + 2 },
        el('span', `group-toggle mdi ${collapsed ? 'mdi-chevron-down-circle-outline' : 'mdi-chevron-up-circle-outline'}`),
        el('span', 'group-title', { text: singleLine(name) }),
        el('span', 'group-count', { text: `(${list.length})` })));
      g.addEventListener('click', () => { if (collapsed) C.collapsedGroups.delete(name); else C.collapsedGroups.add(name); renderList(); });
      g.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const all = [...groups.keys()].map((k) => ({ key: k, path: [k], open: !C.collapsedGroups.has(k) }));
        menu.open(foldMenu(all, name), e.clientX, e.clientY, (action) => {
          if (!isFoldAction(action)) return;
          for (const k of foldChanges(all, action, name)) { if (C.collapsedGroups.has(k)) C.collapsedGroups.delete(k); else C.collapsedGroups.add(k); }
          renderList();
        }, { target: e.target });
      });
      tb.append(g);
      if (collapsed) continue;
      list.forEach((r, i) => {
        const lock = lockOf(r);
        const tr = el('tr', 'data-row' + (i % 2 ? ' odd' : '') + (sel.has(r.key) ? ' selected' : '') + (lock ? ' is-locked' : ''), { 'data-key': r.key, tabindex: '0', ...(lock && { title: lock.title }) },
          el('td', 'icon-col', {}, el('span', `pkg-icon mdi mdi-package-variant-closed${r.app ? '' : ' is-off'}`)));
        for (const c of cols) {
          if (c.key === 'secure') {
            tr.append(el('td', 'secure-col', { title: r.secure ? 'KNX Secure' : t('kein KNX Secure') },
              el('span', `secure-icon mdi mdi-shield-lock${r.secure ? '' : ' is-off'}`)));
            continue;
          }
          const v = c.key === 'added' ? new Date(r.added).toLocaleDateString(locale()) : r[c.key];
          const tip = c.key === 'schema' ? schemaTip(r) : keepSpaces(v);
          tr.append(el('td', '', { title: lock ? `${tip}\n${lock.title}` : tip }, CATALOG_SEARCH.products.columns[c.key] ? highlight(v, 'products', c.key) : document.createTextNode(singleLine(v))));
        }
        tr.append(el('td', 'fill'));
        if (props.draggable && !lock) {
          tr.draggable = true;
          tr.addEventListener('dragstart', (e) => {
            if (!sel.has(r.key)) sel.only(r.key);
            e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(selection({ unlocked: true })));
            e.dataTransfer.effectAllowed = 'copy';
          });
        }
        tb.append(tr);
      });
    }
    table.append(tb);
    list.replaceChildren(table);
    listSig = sig;
    const act = sel.active();
    sel.prune([...list.querySelectorAll('tr.data-row')].map((x) => x.dataset.key));
    if (act !== null && sel.active() !== act && rows.some((r) => r.key === act)) quietly(() => sel.set({ active: act }));
    sel.sync();
    updateButtons();
    props.onSelect?.();
  }

  function openMenu(r, e) {
    e.preventDefault();
    const btn = (id) => q(`#${id}`);
    const item = (action, icon, label, b, shortcut) => ({ action, icon, label, shortcut, disabled: !b || b.disabled, title: b?.title ?? '' });
    const items = [
      item('open', 'tune-variant', t('Öffnen'), btn('catalog-open'), 'open'),
      item('export', 'tray-arrow-up', t('Exportieren'), btn('catalog-export')),
      item('remove', 'delete-outline', t('Entfernen'), btn('catalog-delete'), 'delete'),
    ].filter((it) => it.action !== 'export' || btn('catalog-export'));
    const extra = [...host.querySelectorAll('.cat-toolbar .tool-btn[data-action]')].filter((b) => !b.hidden);
    if (extra.length) items.push({ separator: true }, ...extra.map((b) => ({ action: `x:${b.dataset.action}`, icon: [...b.querySelector('.mdi')?.classList ?? []].find((c) => c.startsWith('mdi-'))?.slice(4) ?? 'circle-small',
      label: b.textContent.trim(), disabled: b.disabled, title: b.title })));
    const more = props.contextItems?.() ?? [];
    if (more.length) items.push(...more);
    menu.open(items, e.clientX, e.clientY, (action) => {
      if (action === 'open') { const s = selectedRow(); if (s) open(s); }
      else if (action === 'export') exportSelected();
      else if (action === 'remove') removeSelected();
      else if (!action.startsWith('x:')) props.onContextPick?.(action);
      else extra.find((b) => `x:${b.dataset.action}` === action)?.click();
    }, { target: e.target });
  }

  function selection({ unlocked = false, fassungen = false } = {}) {
    return C.rows.filter((x) => sel.has(x.key) && !(unlocked && lockOf(x))).map((x) => ({
      pid: x.p.id, appId: x.app?.id, name: x.name, schema: x.p.schema, ...(lockOf(x) && { lockTitle: lockOf(x).title }),
      ...(fassungen && { fassungen: (x.fassungen ?? [x.p]).map((f) => f.id) }),
      ...(x.p.items?.length && { item: x.it.id, ...(x.it.product?.orderNumber && { order: x.it.product.orderNumber }) }),
      ...(x.it?.medium?.length && { medium: [...x.it.medium] }), ...(x.it?.product?.coupler && { coupler: true }), ...(x.it?.product?.ipEnabled && { ipEnabled: true }),
      ...(x.it?.product?.text && { productText: x.it.product.text }),
    }));
  }

  function updateButtons() {
    const one = selectedRow();
    q('#catalog-open').disabled = !one || sel.count() > 1 || !one.app;
    q('#catalog-delete').disabled = !sel.count();
    q('#catalog-delete').title = sel.count() > 1 ? t('{n} markierte Produkte entfernen', { n: sel.count() }) : t('Markiertes Produkt entfernen');
    const exp = q('#catalog-export');
    if (exp) {
      const n = selectedFiles().length;
      exp.disabled = !n || exporting;
      exp.title = exporting ? t('Export läuft …') : !n ? t('Zum Exportieren zuerst Produkte im Katalog markieren')
        : n === 1 ? t('Original-Datei des markierten Produkts herunterladen (unverändert, wie importiert)')
          : t('{n} Original-Dateien der markierten Produkte herunterladen (nacheinander, unverändert)', { n });
    }
  }

  function stats() {
    const n = (x) => (x ?? 0).toLocaleString(locale());
    const r = selectedRow();
    const out = [];
    if (sel.count() > 1) {
      const marked = C.rows.filter((x) => sel.has(x.key));
      out.push([t('Auswahl'), [[t('Produkte'), n(marked.length)], [t('Dateien'), n(new Set(marked.map((x) => x.p.id)).size)]]]);
    }
    if (r) out.push([r.name, [[t('Parameter'), n(r.app?.params)], [t('Kommunikationsobjekte'), n(r.app?.coms)]]]);
    out.push([t('Katalog'), [
      [t('Dateien'), n(C.products.length)], [t('Produkte'), n(C.rows.length)],
      [t('Hersteller'), n(new Set(C.rows.map((x) => x.manufacturer)).size)],
      [t('Applikationen'), n(C.products.reduce((s, p) => s + (p.apps?.length ?? 0), 0))],
      [t('davon mit KNX Secure'), n(C.products.reduce((s, p) => s + (p.apps ?? []).filter((a) => a.secure).length, 0))],
      [t('Dateigröße gesamt'), fmtBytes(C.products.reduce((s, p) => s + (p.size ?? 0), 0), locale())],
    ]]);
    return out;
  }

  function details() {
    const r = selectedRow();
    if (!r) return null;
    return catalogInfo(r);
  }

  return {
    load, render, importFiles, productEntry, stats, details, selection, nodePath,
    createProjectTree(host, o) {
      let node = 'all';
      const expanded = new Set();
      const build = () => ({ key: 'all', title: t('Hersteller'), ...buildCatalogTree(o.paths(), undefined, C.rows.map((row) => row.path)) });
      const view = createTreeView(host, { build, node: () => node, setNode: (k) => { node = k; }, expanded, signal: o.signal, idPrefix: o.idPrefix,
        makerIds: () => new Map([...globalMakerIds(), ...(o.makerIds?.() ?? [])]), onPick: (k) => o.onPick?.(k), counts: false });
      const keys = () => keysOf(build());
      const has = (key) => keys().has(key);
      return {
        render: view.render, stop: view.stop, expanded, has,
        node: () => node,
        adopt: (st) => {
          const r = adoptInto(keys(), st, node);
          node = r.node;
          if (r.expanded) { expanded.clear(); for (const k of r.expanded) expanded.add(k); }
          return node;
        },
      };
    },
    treeState: () => ({ node: C.node, expanded: new Set(C.expanded) }),
    adoptTree(st) {
      const r = adoptInto(keysOf(fullTree()), st, C.node);
      C.node = r.node;
      if (r.expanded) { C.expanded.clear(); for (const k of r.expanded) C.expanded.add(k); }
      renderTree();
      renderList();
      return C.node;
    },
    paths: () => C.rows.map((row) => row.path),
    update(next = {}) { props = { ...props, ...next }; },
    destroy() {
      toolFit?.destroy();
      menu.destroy();
      online?.destroy();
      sel.destroy();
      imp.dlg?.destroy();
      loadState.destroy();
      rebuildHint?.destroy();
      columns?.destroy();
      columns = null;
      search.destroy();
      ac.abort();
      gTree.stop();
      treeEl.replaceChildren();
      for (const a of ['tabindex', 'aria-label', 'aria-activedescendant']) treeEl.removeAttribute(a);
      q('#catalog-list').replaceChildren();
    },
  };
}
