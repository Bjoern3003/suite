import { etsVersion } from '../core/format.js';
import { deviceLabel } from '../core/device-label.js';
import { ApiError, isUnreachable } from '../platform/api-client.js';
import { ask, YES_NO_SAFE, messageBlocks } from './dialog.js';
import { askForm } from './form-dialog.js';
import { mediumRefusal } from './link-dialog.js';
import { createCatalogAddProgress } from './catalog-add-progress.js';
import { DRAG_TYPE } from './topology-tree.js';
import { productSchemaLock } from './schema-lock.js';
import { t, tn } from './i18n.js';
import { listNames } from './name-list.js';
import { pathUnder } from '../core/catalog-tree.js';
import { displayManufacturerOf, makerSymbol, makerIconId, chosenProduct, globalEntryOf, hardwareItemFor, holdsProduct, entryName, shownItem } from '../core/meta.js';
import { isProdFile } from './catalog-view.js';
import { OK, rootOf, addressTakenText } from './project-kit.js';
import { N_ } from '../core/i18n.js';
import { projectOp, beginOp, stepLabel as L, stepSel, created } from './project-step.js';

const takeText = (todo, i) => (todo.length === 1 ? t('{name} wird übernommen …', { name: todo[0].label ?? '' }) : t('Produkt {i} von {n} wird übernommen …', { i: i + 1, n: todo.length }));
const addText = (todo, i) => (todo.length === 1 ? t('{name} wird hinzugefügt …', { name: todo[0].label ?? '' }) : t('Gerät {i} von {n} wird hinzugefügt …', { i: i + 1, n: todo.length }));
const STEP_TAKE = N_('Eintrag „{name}“ in den Projektkatalog übernommen');
const STEP_TAKE_MANY = N_('{n} Einträge in den Projektkatalog übernommen');
const STEP_DEVICE_ADDED = N_('Gerät „{name}“ angelegt');
const STEP_DEVICES_ADDED = N_('{n} Geräte angelegt');
const STEP_ENTRY_REMOVED = N_('Projektkatalog-Eintrag „{name}“ entfernt');
const STEP_ENTRIES_REMOVED = N_('{n} Projektkatalog-Einträge entfernt');
const STEP_CLEANUP = N_('Projektkatalog aufgeräumt');

const devicesNom = (n) => tn(n, '1 Gerät', '{n} Geräte');

export function createProjectCatalog(sh) {
  const { ctx, api, P, RO, setStatus } = sh;
  const { B, F } = sh;
  const { hashOf, selKey, writeHash } = sh;
  const { refresh } = sh;
  const { nav, savePanes } = sh;
  const { REFUSE_TEXT, renderPanes, renderWindow, setTabHash, syncTakeButton } = sh;
  const appLabel = (...a) => sh.appLabel(...a);
  const askCertificates = (...a) => sh.askCertificates(...a);

  const carrierOf = (d, it, first = null) => [...(first ? [first] : []), ...d.catalog].map((entry) => { const hit = chosenProduct(entry, it); return hit && { entry, ...hit }; }).find(Boolean);
  const inProject = (d, it) => !!it.pid && d.catalog.some((e) => holdsProduct(e, it));

  async function hardwareChoice(d, entry, appId, it) {
    const list = (entry.hardwareItems ?? []).filter((x) => x.appId === appId);
    if (!list.length) return {};
    const hits = it.item && it.order ? list.filter((x) => x.product.orderNumber === it.order) : list;
    const only = !it.item ? hardwareItemFor(entry, appId, d.project.devices) : hits.length === 1 ? hits[0] : null;
    if (only) return { productRef: only.productRefId };
    const r = await askForm({
      title: t('Produkt wählen'), icon: 'help-circle-outline', size: 'l',
      fields: [{ key: 'product', type: 'select', label: t('Das Produkt zu „{name}“ ist nicht eindeutig. Welches hat das neue Gerät?', { name: it.label ?? '' }), value: '',
        options: [{ value: '', label: t('Produkt wählen') }, ...(hits.length ? hits : list).map((x) => ({ value: x.productRefId, label: [x.product.orderNumber, x.name].filter(Boolean).join(' · ') }))] }],
      validate: (v) => (v.product ? '' : t('Bitte ein Produkt wählen.')),
    });
    return r?.product ? { productRef: r.product } : null;
  }

  const skippedText = (list) => (!list.length ? '' : t('Der Eintrag im Projektkatalog wird verwendet, nur seine fehlende Katalogzeile wurde ergänzt. Nicht übernommen: {list}',
    { list: [...new Set(list.map((x) => [x.orderNumber, x.name].filter(Boolean).join(' · ')))].join('; ') }));

  function entryRows(d) {
    return d.catalog.map((e) => {
      const app = e.apps?.[0];
      const shown = shownItem(e, d.project?.devices);
      const used = e.usedBy?.length ?? 0;
      const inGlobal = !!globalEntryOf(P.global, e);
      const busy = tn(used, 'Wird von 1 Gerät verwendet – erst möglich, wenn kein Gerät den Eintrag nutzt.', 'Wird von {n} Geräten verwendet – erst möglich, wenn kein Gerät den Eintrag nutzt.');
      return {
        id: e.id, name: entryName(e, d.project?.devices), version: app ? etsVersion(app.version) : '', file: e.file, usedBy: used,
        manufacturer: displayManufacturerOf(e) ?? '', makerId: makerIconId(e.manufacturerId),
        paths: e.items?.length ? e.items.map((it) => [displayManufacturerOf(e, e.apps?.find((a) => a.id === it.appId)) || '?', ...(it.sectionPath ?? [])]) : [[displayManufacturerOf(e) || '?']],
        order: shown?.product?.orderNumber ?? '', medium: (shown?.medium ?? []).join(','), appName: app ? appLabel(app) : '', secure: !!app?.secure,
        appId: e.items?.[0] ? e.items[0].appId ?? undefined : app?.id, product: shown?.name ?? app?.name, item: e.items?.[0]?.id,
        used: used ? devicesNom(used) : t('ungenutzt'), inGlobal, global: inGlobal ? t('Ja') : t('Nein'),
        removeReason: used ? t('Entfernen: {reason}', { reason: busy }) : '',
        lock: productSchemaLock(d.project, e, { viewer: RO, item: shown }),
        busy: used ? busy : '',
      };
    });
  }

  const pcatCur = (x) => (x.pcatSel && (entryRows(x).some((r) => r.paths.some((p) => pathUnder(p, x.pcatSel))) || (ctx.catalog?.paths?.() ?? []).some((p) => pathUnder(p, x.pcatSel))) ? x.pcatSel : null);
  const pcatRows = (x) => { const cur = pcatCur(x); return entryRows(x).filter((r) => !cur || r.paths.some((p) => pathUnder(p, cur))); };
  const pcatCrumbs = (titles) => titles.map((label, i) => ({ label, ...(i === 0 ? { icon: makerSymbol(label)?.icon ?? 'domain' } : { icon: 'folder-outline' }) }));

  async function loadGlobal(d) {
    try { P.global = await api.catalog.list(); } catch { P.global = []; }
    if (P.data.get(P.active) === rootOf(d)) renderPanes(rootOf(d), (p) => p.panel === 'catalog');
  }

  async function ensureEntry(d, { pid, file, label, item, appId }, { forDevice = true, report = {}, op = null } = {}) {
    if (pid) { const ex = d.catalog.find((e) => e.id === pid); if (ex) { report.existing = true; return ex; } }
    const run = (fn) => (op ? op.run(fn) : projectOp(api, { label: L(STEP_TAKE, { name: label ?? '' }), jump: { view: 'catalog', ...(pid && { focus: { id: pid, item, appId } }) } }, fn));
    const byId = async (id) => { await refresh(d); return d.catalog.find((e) => e.id === id); };
    try {
      const r = await run(() => api.projects.catalog.add(d.id, { pid, file, appId, item }));
      report.existing = !!r.existing;
      report.skipped = r.skipped ?? [];
      return await byId(r.entry.id);
    } catch (e) {
      const c = e instanceof ApiError && e.status === 409 ? e.data?.conflict : null;
      if (!c?.entries?.length) throw e;
      const old = c.entries[0];
      const oldText = old.apps.map((a) => `${appLabel(a)} ${etsVersion(a.version)}`).join(', ');
      const differs = `${t('„{label}“ weicht vom Eintrag im Projektkatalog ab (gleiche Applikationsversion, andere Datei):', { label })}\n\n    ${oldText}\n\n`;
      if (c.inUse.length) {
        await ask(differs
          + `${tn(c.inUse.length, 'Der Projektkatalog-Eintrag wird von 1 Gerät verwendet und kann erst ersetzt werden, wenn kein Gerät ihn nutzt.', 'Der Projektkatalog-Eintrag wird von {n} Geräten verwendet und kann erst ersetzt werden, wenn kein Gerät ihn nutzt.')} `
          + (forDevice ? t('Das neue Gerät verwendet den vorhandenen Projektkatalog-Eintrag.') : t('Der vorhandene Eintrag bleibt.')), { title: t('Projektkatalog'), icon: 'information-outline', buttons: OK() });
        return byId(old.id);
      }
      if (await ask(differs
        + (forDevice ? t('Projektkatalog-Eintrag durch den neuen Stand ersetzen? Bei „Nein“ verwendet das Gerät den vorhandenen Eintrag.')
          : t('Projektkatalog-Eintrag durch den neuen Stand ersetzen? Bei „Nein“ bleibt der vorhandene Eintrag.')), { title: t('Projektkatalog-Eintrag ersetzen'), kind: 'danger', icon: 'alert-outline' })) {
        const r = await run(() => api.projects.catalog.add(d.id, { pid, file, appId, item, replace: true }));
        return byId(r.entry.id);
      }
      return byId(old.id);
    }
  }

  function dropOn(d, line, dt, space = null, trade = null, segment = null) {
    if (sh.frozen(d)) return null;
    const { items, files } = droppedProducts(dt);
    if (!items.length && !files.length) { if (dt.files?.length) setStatus(t('Nur .knxprod-Dateien können hinzugefügt werden.'), 'hint'); return null; }
    return addDevices(d, { items, files, line, space, trade, segment });
  }

  function droppedProducts(dt) {
    let items = [];
    try { items = JSON.parse(dt.getData(DRAG_TYPE) || '[]'); } catch { items = []; }
    return { items, files: [...(dt.files ?? [])].filter(isProdFile) };
  }

  async function dropOnCatalog(d, dt) {
    if (sh.frozen(d)) return [];
    const { items, files } = droppedProducts(dt);
    if (!items.length && !files.length) { if (dt.files?.length) setStatus(t('Nur .knxprod-Dateien können übernommen werden.'), 'hint'); return []; }
    return addToProjectCatalog(d, items, files);
  }

  async function refuseDrop(d, dt, text = REFUSE_TEXT) {
    const { items, files } = droppedProducts(dt);
    const todo = items.filter((it) => !inProject(d, it));
    const { errors, fatal, skipped } = todo.length || files.length ? await takeOver(d, todo, files) : { errors: [], fatal: null, skipped: [] };
    setStatus([text, skippedText(skipped), fatal ? fatal.message : errors.length ? t('Fehler: {list}', { list: errors.join('; ') }) : ''].filter(Boolean).join(' · '), fatal ?? (errors.length ? true : 'hint'));
    if (todo.length || files.length) { renderWindow(d); ctx.renderProps(); syncTakeButton(); }
  }

  async function takeOver(d, items, files = []) {
    const todo = [...new Map(items.map((it) => [`${it.pid}|${it.appId ?? it.item ?? ''}`, { pid: it.pid, label: it.name, item: it.item, appId: it.appId, order: it.order }])).values(), ...files.map((f) => ({ file: f, label: f.name }))];
    const added = [];
    const errors = [];
    const skipped = [];
    let fatal = null;
    const brought = new Map();
    let last = null;
    const op = beginOp(api, {
      label: todo.length === 1 ? L(STEP_TAKE, { name: todo[0].label ?? '' }) : L(STEP_TAKE_MANY, { n: todo.length }),
      jump: { view: 'catalog', ...(todo.length === 1 && todo[0].pid && { focus: { id: todo[0].pid, item: todo[0].item, appId: todo[0].appId } }) },
    });
    const prog = createCatalogAddProgress(document.body, { title: t('In den Projektkatalog übernehmen'), text: takeText(todo, 0) });
    for (const [i, it] of todo.entries()) {
      prog.setText(takeText(todo, i));
      try {
        const here = it.pid && carrierOf(d, it);
        if (here && brought.get(here.entry.id) === it.pid) {
          last = here.entry.id;
          if (!added.some((e) => e.id === last)) added.push(here.entry);
          continue;
        }
        const report = {};
        const before = new Set(d.catalog.map((e) => e.id));
        const entry = await ensureEntry(d, it, { forDevice: false, report, op });
        skipped.push(...(report.skipped ?? []));
        if (it.pid) for (const e of d.catalog) if (!before.has(e.id)) brought.set(e.id, it.pid);
        if (entry) last = entry.id;
        if (!report.existing && entry) added.push(entry);
      } catch (e) {
        if (isUnreachable(e)) { fatal = e; break; }
        errors.push(`${it.label}: ${e.message}`);
      }
    }
    try { await prog.finish(); } finally { prog.destroy(); }
    try { await refresh(d); } catch { }
    return { added, errors, fatal, skipped, last };
  }

  async function addToProjectCatalog(d, items, files = []) {
    if (sh.frozen(d)) return [];
    const { added, errors, fatal, skipped, last } = await takeOver(d, items, files);
    if (last) d.entrySel = last;
    if (added.length) await ctx.refreshCatalog?.();
    if (fatal) setStatus(fatal.message, fatal);
    else if (errors.length) setStatus([t('Fehler: {list}', { list: errors.join('; ') }), skippedText(skipped)].filter(Boolean).join(' · '), true);
    else if (skipped.length) setStatus(skippedText(skipped), 'hint');
    renderWindow(d);
    syncTakeButton();
    ctx.renderProps();
    return added;
  }

  async function addDevices(d, { items = [], files = [], line = null, space = null, trade = null, segment = null, unassigned = null, stay = false, panel = null }) {
    if (sh.frozen(d)) return [];
    const todo = [...items.map((it) => ({ pid: it.pid, appId: it.appId, item: it.item, order: it.order, label: it.name })), ...files.map((f) => ({ file: f, label: f.name }))];
    const added = [];
    const errors = [];
    let fatal = null;
    const notices = [];
    const skipped = [];
    const refused = [];
    const run = (fn) => (op ? op.run(fn) : fn());
    const inRooms = unassigned ? unassigned === 'room' : d.panel === 'buildings';
    const dropSel = line ? (segment ? stepSel.segment(line, segment) : stepSel.line(line)) : space ? stepSel.space(space) : trade ? stepSel.trade(trade) : inRooms ? { kind: 'noroom' } : { kind: 'none' };
    const op = beginOp(api, {
      label: todo.length === 1 ? L(STEP_DEVICE_ADDED, { name: todo[0].label ?? '' }) : L(STEP_DEVICES_ADDED, { n: todo.length }),
      jump: created('dev', { view: line || (!space && !trade && !inRooms) ? 'topology' : 'buildings', parent: dropSel }),
    });
    const prog = createCatalogAddProgress(document.body, { title: t('Geräte hinzufügen'), text: addText(todo, 0) });
    for (const [i, it] of todo.entries()) {
      prog.setText(addText(todo, i));
      try {
        const report = {};
        const first = await ensureEntry(d, it, { op, report });
        skipped.push(...(report.skipped ?? []));
        if (!first) throw new Error(t('Projektkatalog-Eintrag fehlt.'));
        const picked = it.file || !(it.appId || it.item) ? { entry: first, appId: first.apps[0]?.id ?? null } : carrierOf(d, it, first);
        if (!picked) throw new Error(t('Das gewählte Produkt ist nicht im Projektkatalog, es wurde kein Gerät angelegt.'));
        const { entry, appId } = picked;
        const item = picked.item ?? entry.items?.find((x) => (x.appId ?? null) === appId) ?? null;
        const choice = item || !appId ? {} : await hardwareChoice(d, entry, appId, it);
        if (!choice) continue;
        const { notice, ...dv } = await run(() => api.projects.devices.add(d.id, { pid: entry.id, ...(appId && { appId }), ...(item && { item: item.id }), ...choice, ...(line && { line }), ...(segment && { segment }), ...(space && { space }) }));
        d.project.devices.push(dv);
        added.push(dv);
        if (notice) notices.push(notice);
        if (trade) {
          try { await run(() => api.projects.trades.setDevice(d.id, trade, dv.id)); } catch (e) { if (isUnreachable(e)) throw e; errors.push(`${it.label}: ${e.message}`); }
        }
      } catch (e) {
        if (e?.data?.code === 'mediumMismatch') refused.push(e);
        else if (isUnreachable(e)) { fatal = e; break; }
        else errors.push(`${it.label}: ${e.message}`);
      }
    }
    try { await prog.finish(); } finally { prog.destroy(); }
    try { await refresh(d); } catch { }
    for (const e of refused) await mediumRefusal(e);
    if (added.length && !stay) { d.tableSel = added[added.length - 1].id; rootOf(d).focus = d.isLower ? 'lower' : 'upper'; savePanes(d); }
    const addrs = added.map((x) => x.address).filter(Boolean);
    const msg = [!added.length ? '' : added.length === 1 ? t('Gerät „{name}“ hinzugefügt', { name: deviceLabel(added[0]) })
      : addrs.length ? t('{n} Geräte hinzugefügt ({list})', { n: added.length, list: addrs.join(', ') }) : t('{n} Geräte hinzugefügt', { n: added.length }),
      addressTakenText(notices)].filter(Boolean).join(' · ');
    if (msg || !(errors.length || fatal)) setStatus(msg || t('Nichts hinzugefügt.'), false);
    if (fatal) setStatus(fatal.message, fatal);
    else if (errors.length) setStatus([t('Fehler: {list}', { list: errors.join('; ') }), skippedText(skipped)].filter(Boolean).join(' · '), true);
    else if (skipped.length) setStatus([msg, skippedText(skipped)].filter(Boolean).join(' · '), 'hint');
    const sel = line ? (segment ? { kind: 'segment', line, segment } : { kind: 'line', line }) : space ? { kind: 'space', space } : trade ? { kind: 'trade', trade } : inRooms ? { kind: 'noroom' } : { kind: 'none' };
    if (!added.length) return added;
    if (panel && d.panel !== panel) sh.setPanel(d, panel);
    if (line) { d.expanded.add(`line:${line}`); if (segment) d.expanded.add(`segment:${line}:${segment}`); }
    else if (space) { B.reveal(d, space); d.expanded.add(`space:${space}`); } else if (trade) { F.reveal(d, sel); d.expanded.add(`trade:${trade}`); } else d.expanded.add(inRooms ? 'noroom' : 'none');
    if (stay) { renderWindow(d); ctx.renderProps(); await askCertificates(d, added); return added; }
    if (added.length) d.center = 'devices';
    const same = selKey(d.sel) === selKey(sel) && (d.isLower || ctx.view === 'project');
    if (same) { savePanes(d); renderWindow(d); if (!d.isLower) setTabHash(d); else writeHash(rootOf(d)); } else if (d.isLower || location.hash !== hashOf(d.id, sel)) { d.pendingTableSel = d.tableSel; nav(d, sel); }
    ctx.renderProps();
    await askCertificates(d, added);
    return added;
  }

  function productLines(e) {
    const ver = (appId) => { const a = e.apps?.find((x) => x.id === appId) ?? e.apps?.[0]; return a ? ` ${etsVersion(a.version)}` : ''; };
    const lines = e.items?.length ? e.items.map((it) => `${it.name}${ver(it.appId)}`) : e.hardwareItems?.length ? e.hardwareItems.map((it) => `${it.name}${ver(it.appId)}`) : (e.apps ?? []).map((a) => `${appLabel(a)} ${etsVersion(a.version)}`);
    return [...new Set(lines)];
  }
  async function removeEntry(d, pid) {
    const row = entryRows(d).find((r) => r.id === pid);
    if (!row || row.removeReason) { if (row?.removeReason) setStatus(row.removeReason, 'hint'); return; }
    const e = d.catalog.find((x) => x.id === pid);
    const lines = e ? productLines(e) : [];
    const q = lines.length > 1
      ? { content: messageBlocks([{ items: lines }]) }
      : null;
    const what = q ? t('Eintrag endgültig aus dem Projektkatalog entfernen?') : t('„{name}“ endgültig aus dem Projektkatalog entfernen?', { name: `${row.name} ${row.version}` });
    if (!(await ask(what, { ...q, title: t('Projektkatalog-Eintrag entfernen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    try {
      await projectOp(api, { label: L(STEP_ENTRY_REMOVED, { name: row.name }), object: { kind: 'catalogEntry', id: pid, text: row.name } }, () => api.projects.catalog.remove(d.id, pid));
      setStatus(t('„{name}“ aus dem Projektkatalog entfernt.', { name: row.name }));
    } catch (e) { setStatus(e.message, e); }
    d.entrySel = null;
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    renderWindow(d);
    ctx.renderProps();
  }

  async function removeEntries(d, pids) {
    if (P.removeBusy) return;
    const rows = [...new Set(pids)].map((id) => entryRows(d).find((r) => r.id === id)).filter(Boolean);
    const free = rows.filter((r) => !r.removeReason);
    if (free.length < 2) { await removeEntry(d, (free[0] ?? rows[0])?.id); return; }
    const kept = rows.length - free.length;
    const keptText = kept ? tn(kept, '1 markierter Eintrag wird verwendet und bleibt erhalten.', '{n} markierte Einträge werden verwendet und bleiben erhalten.') : '';
    const head = `${t('{n} Einträge endgültig aus dem Projektkatalog entfernen?', { n: free.length })}\n\n${listNames(free.map((r) => `${r.name} ${r.version}`))}`;
    if (!(await ask(keptText ? `${head}\n\n${keptText}` : head, { title: t('Projektkatalog-Einträge entfernen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    P.removeBusy = true;
    try {
      let failed = 0;
      let firstError = '';
      const batch = globalThis.crypto.randomUUID();
      await projectOp(api, { label: L(STEP_ENTRIES_REMOVED, { n: free.length }), object: { kind: 'catalogEntry', id: free[0].id, text: free[0].name } }, async () => {
        for (const r of free) {
          try { await api.projects.catalog.remove(d.id, r.id, { batch }); } catch (e) { failed++; firstError ||= e.message; }
        }
      });
      if (failed) setStatus(tn(failed, '{n} von {total} Einträgen konnte nicht entfernt werden ({error}).', '{n} von {total} Einträgen konnten nicht entfernt werden ({error}).', { total: free.length, error: firstError }), 'hint');
      else setStatus(t('{n} Einträge aus dem Projektkatalog entfernt.', { n: free.length }));
      d.entrySel = null;
      try { await refresh(d); } catch (e) { setStatus(e.message, e); }
      renderWindow(d);
      ctx.renderProps();
    } finally { P.removeBusy = false; }
  }

  async function cleanup(d) {
    if (!(await ask(`${t('Projektkatalog aufräumen?')}\n\n${t('Alle Einträge, die von keinem Gerät verwendet werden, werden aus dem Projektkatalog entfernt.')}`, { title: t('Projektkatalog aufräumen'), kind: 'warning', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    let res;
    const before = d.catalog;
    try { res = await projectOp(api, { label: L(STEP_CLEANUP), jump: { view: 'catalog' } }, () => api.projects.catalog.cleanup(d.id)); } catch (e) { setStatus(e.message, e); return; }
    let refreshError = null;
    try { await refresh(d); } catch (e) { refreshError = e; }
    renderWindow(d);
    const removed = res.removed.map((e) => before.find((x) => x.id === e.id) ?? e);
    const n = removed.length;
    if (!n) { setStatus(t('Nichts zu entfernen – alle Einträge werden von Geräten verwendet.')); if (refreshError) setStatus(refreshError.message, refreshError); return; }
    const one = n === 1 && productLines(removed[0]).length <= 1;
    setStatus(one ? t('1 Eintrag entfernt: {product}', { product: productLines(removed[0])[0] ?? '' })
      : tn(n, '1 Eintrag entfernt.', '{n} Einträge entfernt.'));
    if (refreshError) setStatus(refreshError.message, refreshError);
    if (one) return;
    await ask(tn(n, '1 Eintrag entfernt:', '{n} Einträge entfernt:'), { title: t('Projektkatalog aufräumen'), icon: 'information-outline', buttons: OK(), content: messageBlocks([{ items: [...new Set(removed.flatMap(productLines))] }]) });
  }

  return { entryRows, pcatCur, pcatRows, pcatCrumbs, loadGlobal, ensureEntry, dropOn, droppedProducts, dropOnCatalog, refuseDrop, addToProjectCatalog, addDevices, removeEntry, removeEntries, cleanup };
}
