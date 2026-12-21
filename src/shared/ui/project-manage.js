import { $, el } from './dom.js';
import { ask, YES_NO_SAFE } from './dialog.js';
import { askDeleteProject } from './project-delete-dialog.js';
import { askForm } from './form-dialog.js';
import { createProjectHome } from './project-home.js';
import { prepareCover, CoverError, COVER_ACCEPT } from './cover-image.js';
import { createProjectTransfer, isLocked } from './project-transfer.js';
import { createProjectSnapshots, reasonText } from './project-snapshots.js';
import { schemaOfNamespace, schemaText } from './project-tags.js';
import { etsCaps, upgradeTarget, schemaChoiceLabel, ETS5_SCHEMA, ETS6_SCHEMA, NEW_PROJECT_SCHEMAS, PROJECT_NAME_MAX } from '../core/schema-caps.js';
import { t, tn, locale } from './i18n.js';
import { createImportDialog } from './import-dialog.js';
import { commentPlain, commentText } from '../core/rtf.js';
import { isCharset, projectCharset, ETS_CHARSET_IDS } from '../core/charset.js';
import { loadSettings, CHARSETS } from './settings-view.js';
import { noteGone } from '../core/nearest-node.js';
import { N_ } from '../core/i18n.js';
import { projectOp, stepLabel as L } from './project-step.js';

const STEP_PROJECT_NAME = N_('Projekt umbenannt');
const STEP_PROJECT_DESCRIPTION = N_('Projektbeschreibung geändert');
const STEP_PROJECT_PROPS = N_('Projekteigenschaften geändert');
const STEP_PROJECT_TAGS = N_('Projekt-Tags geändert');
const STEP_COVER_SET = N_('Projektbild geändert');
const STEP_COVER_REMOVED = N_('Projektbild entfernt');

export function createProjectManage(sh) {
  const { ctx, api, P, RO, setStatus } = sh;
  const { forgetNav } = sh;
  const { closeProject, dropDeviceTabs, flushFailedText, flushProject, forgetHistory, isActive, openIds, refresh, saveOpen, takeProject } = sh;
  const { forgetPanes } = sh;
  const { renderWindow, syncTakeButton } = sh;
  const editingProps = (...a) => sh.editingProps(...a);
  const openProjectFiles = (...a) => sh.openProjectFiles(...a);
  const routeProjects = (...a) => sh.routeProjects(...a);
  const showHome = (...a) => sh.showHome(...a);
  const syncDeviceTabs = (...a) => sh.syncDeviceTabs(...a);
  const redrawDevice = (...a) => sh.redrawDevice(...a);

  const openHashOf = (id) => { const h = P.open.some((o) => o.id === id) ? P.data.get(id)?.lastHash : null; return typeof h === 'string' ? h : `#/prj/${id}`; };
  function ensureTransfer() {
    return (P.transfer ??= RO
      ? createProjectTransfer({
        api, setStatus, ask, mode: 'open',
        onImported: async (p) => {
          if (!P.open.some((o) => o.id === p.id)) { P.open.push({ id: p.id, name: p.name }); }
          ctx.renderTabs();
        },
        onOpen: (id) => { location.hash = openHashOf(id); },
      })
      : createProjectTransfer({
        api, setStatus, ask,
        beforeSend: async (id) => { if (await flushProject(id)) return true; setStatus(flushFailedText(), 'hint'); return false; },
        closeForExport: async (prj) => { await closeProject(prj.id); return !P.open.some((o) => o.id === prj.id); },
        isOpen: (id) => P.open.some((o) => o.id === id),
        beforeOverwrite: (id) => dropDeviceTabs(id, null, { forget: false }),
        afterOverwrite: async (id, { overwritten = true } = {}) => { if (overwritten) forgetHistory(id); await reloadProject(id); await refreshHome(); },
        onImported: async (p) => { P.homeSel = p.id; if (ctx.view === 'projects') await showHome(); },
        onOpen: (id) => { location.hash = openHashOf(id); },
      }));
  }
  const pickInput = RO ? el('input', '', { type: 'file', id: 'project-open-file', accept: '.knxproj', hidden: '' }) : null;
  if (pickInput) {
    pickInput.addEventListener('change', () => { const files = [...pickInput.files]; pickInput.value = ''; if (files.length) openProjectFiles(files); });
    document.body.append(pickInput);
  }
  async function unlockFor(id, info = {}) {
    ensureHome();
    let cur = P.projects.find((x) => x.id === id) ?? P.open.find((x) => x.id === id);
    if (!cur) { try { cur = (await api.projects.list()).find((x) => x.id === id); } catch { cur = null; } }
    return P.transfer.unlockProject({ id, name: cur?.name ?? id, unlockOnly: !!info?.unlockOnly });
  }

  async function unlockFromHome(id) {
    P.homeSel = id;
    if (!(await unlockFor(id, { unlockOnly: true }))) return;
    await refreshHome();
  }
  async function lockFromHome(id) {
    P.homeSel = id;
    try { await api.projects.lock(id); forgetHistory(id); } catch (e) { setStatus(e.message, e); }
    await refreshHome();
  }
  async function closeFromHome(id) {
    P.homeSel = id;
    await closeProject(id);
    await refreshHome();
  }

  async function changePasswordFor(id, mode) {
    ensureHome();
    const cur = P.projects.find((x) => x.id === id) ?? P.open.find((x) => x.id === id);
    if (!cur) return;
    if (!(await P.transfer.changePassword({ id, name: cur.name }, mode))) return;
    try { P.projects = await api.projects.list(); noteCoverTags(P.projects); } catch { }
    if (ctx.view === 'projects') P.home.update({ projects: P.projects, selected: P.homeSel, open: openIds() });
    ctx.renderProps();
  }
  async function snapshotsFor(id, action) {
    ensureHome();
    const cur = P.projects.find((x) => x.id === id) ?? P.open.find((x) => x.id === id);
    if (!cur) return;
    let opened = false;
    if (P.projects.find((x) => x.id === id)?.locked) {
      if (!(await unlockFor(id, cur))) return;
      opened = !P.open.some((o) => o.id === id);
    }
    try { await action({ id, name: cur.name }); } finally {
      if (opened && !P.open.some((o) => o.id === id)) { try { await api.projects.lock(id); } catch { } }
      await refreshHome();
    }
  }
  async function refreshHome() {
    if (ctx.view === 'projects') await showHome(); else ctx.renderProps();
  }
  const schemaLine = (p) => schemaText(schemaOfNamespace(p?.namespace) ?? p?.etsSchema);
  const tagOffer = (p) => () => [...P.projects.flatMap((x) => x.tags ?? []), ...(p.tags ?? [])];
  let tagRestore = null;
  const tagJobs = new Map();
  const tagLive = new Map();
  const tagListLoaded = new Set();
  const tagRecent = [];
  const hasTags = (p) => p?.etsSchema == null || etsCaps(p.etsSchema).tags !== false;
  const tagsRechecked = new Set();
  const tagsField = (p, fullState = false) => {
    if (!hasTags(p)) return null;
    if (fullState && !RO && p.tags === undefined && !tagsRechecked.has(p.id)) {
      tagsRechecked.add(p.id);
      recheckProject(p.id);
    }
    if (ctx.view !== 'projects' && !RO && (!P.projects.length || !tagListLoaded.has(p.id))) {
      tagListLoaded.add(p.id);
      api.projects.list().then((l) => { P.projects = l; }).catch(() => { });
    }
    return { key: 'tags', kind: 'tags', value: p.tags ?? [], offer: tagOffer(p), recent: tagRecent, readonly: RO,
      restore: tagRestore?.id === p.id ? tagRestore : undefined,
      onCreate: (field) => tagLive.set(p.id, field),
      onChange: (tags, hint) => saveTags(p.id, tags, hint) };
  };
  async function recheckProject(id) {
    const d = P.data.get(id);
    if (!d) return;
    try { await refresh(d); } catch (e) {
      if (isLocked(e)) await reloadProject(id, { locked: true });
      return;
    }
    if (!editingProps()) ctx.renderProps();
  }
  async function refreshAfterProgram(id) {
    const d = P.data.get(id);
    if (!d) return;
    try { await refresh(d); } catch (e) {
      if (isLocked(e)) await reloadProject(id, { locked: true });
      return;
    }
    syncDeviceTabs(d);
    if (isActive(id)) { try { renderWindow(d); } catch { } }
    if (isActive(id)) keepFocus(() => { try { redrawDevice(d); } catch { } });
    ctx.renderProps();
  }
  function keepFocus(fn) {
    const a = document.activeElement;
    const ref = a?.closest?.('.param[data-ref]')?.dataset.ref;
    const sel = ref && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
    fn();
    if (!ref || document.activeElement === a) return;
    for (const host of ctx.areaHosts?.() ?? [document]) {
      const f = [...host.querySelectorAll('.param[data-ref]')].find((r) => r.dataset.ref === ref)?.querySelector('input:not([disabled]), textarea');
      if (!f) continue;
      f.focus();
      if (sel) { try { f.setSelectionRange(...sel); } catch { } }
      return;
    }
  }
  async function upgradeSchema(id) {
    if (RO) return;
    const prj = P.projects.find((x) => x.id === id) ?? P.open.find((x) => x.id === id) ?? P.data.get(id)?.project;
    const name = prj?.name ?? id;
    const from = Number.isInteger(prj?.etsSchema) ? prj.etsSchema : null;
    const next = from === null ? null : upgradeTarget(from);
    const own = next === null && from !== null && !!prj.productsBehind;
    const to = own ? from : next;
    if (to === null) { setStatus(t('Das Projekt hat schon das höchste Schema.'), 'hint'); return; }
    const classChange = from <= ETS5_SCHEMA && to > ETS5_SCHEMA;
    const news = classChange
      ? t('Die Linien bekommen Segmente. Neue Raumnutzungen und der Projekt-Typ werden freigegeben.')
      : to === ETS6_SCHEMA ? t('Neue Raumnutzungen, der Funktionstyp „Steckdose schalten“ und Nutzungs-Tags werden freigegeben.')
        : to > ETS5_SCHEMA ? t('Neue Raumnutzungen werden freigegeben.') : t('Das Projekt wird in ein höheres Schema der ETS5 umgeschrieben.');
    const closing = t('Das Projekt wird dafür geschlossen und ist bis zum Ende des Anhebens für alle gesperrt; offene Änderungen werden vorher gespeichert. Danach wird es nicht von selbst wieder geöffnet.');
    const text = (own ? [
      t('Projekt „{name}“ hat schon Schema {schema}, aber Produktdaten seines Projektkatalogs haben noch ein älteres.', { name, schema: to }),
      t('Nur diese Produktdaten werden umgeschrieben. Bekommt eine Applikation dabei eine neue Kennung, wird sie auch in den Geräten geändert.'),
      closing,
      t('Vorher wird automatisch ein Checkpoint angelegt; über „Sicherungen …“ und „Zurücksetzen …“ kommt das Projekt auf den jetzigen Stand zurück.'),
    ] : [
      t('Projekt „{name}“ hat Schema {from} und wird auf {target} angehoben.', { name, from, target: schemaChoiceLabel(to, t) }),
      news,
      ...(classChange ? [t('Das Projekt wird danach ein ETS6-Projekt und lässt sich nicht mehr in der ETS5 öffnen.')] : []),
      t('Die Projektdateien und alle Produktdaten des Projektkatalogs werden umgeschrieben.'),
      closing,
      t('Vorher wird automatisch ein Checkpoint angelegt; über „Sicherungen …“ und „Zurücksetzen …“ kommt das Projekt auf Schema {schema} zurück.', { schema: from }),
    ]).join(' ');
    const doneText = (schema) => (own ? t('Produktdaten von Projekt „{name}“ auf Schema {schema} angehoben.', { name, schema }) : t('Projekt „{name}“ auf Schema {schema} angehoben.', { name, schema }));
    const v = await askForm({ title: t('Schema anheben'), icon: 'alert-outline', okLabel: t('Anheben'), safeCancel: true, text,
      note: { text: t('Das Anheben bildet die Umwandlung der ETS nach. Es ist nicht garantiert, dass das Projekt danach in jedem Punkt identisch arbeitet. Wenn Sie eine ETS6 mit Lizenz haben, heben Sie das Projekt besser dort an: in der ETS6 importieren, exportieren und danach hier importieren. Um das hier angehobene Projekt wieder in der ETS zu öffnen, brauchen Sie ein externes Signierprogramm, das das Projekt signieren kann.'), warn: true },
      fields: [] });
    if (!v) return;
    if (P.open.some((o) => o.id === id)) {
      try { await sh.flushView?.(id); } catch { }
      if (!(await flushProject(id))) { setStatus(t('Das Schema wurde nicht angehoben: Offene Änderungen an Geräten konnten nicht gespeichert werden.'), 'hint'); return; }
    }
    const stepList = [
      { id: 'master', label: t('Stammdaten für Schema {to} laden', { to }) },
      { id: 'raw', label: t('Projektdateien umwandeln') },
      { id: 'products', label: t('Produktdaten umwandeln') },
      { id: 'checkpoint', label: t('Sicherung anlegen') },
      { id: 'finish', label: t('Abschließen') },
    ];
    const rowOf = (sid, st = {}, done) => {
      const text = (sid === 'raw' || sid === 'products') && st.total > 0
        ? tn(st.total, '{fertig} von 1 Datei', '{fertig} von {gesamt} Dateien', { fertig: (done ? st.total : st.done ?? 0).toLocaleString(locale()), gesamt: st.total.toLocaleString(locale()) })
        : undefined;
      if (done) return { state: 'ok', ...(text && { text }) };
      return { state: 'running', ...(text && { progress: Math.min(1, (st.done ?? 0) / st.total), text }) };
    };
    let dlg = null;
    let current = 'master';
    let lastSteps = {};
    const show = (snap) => {
      if (!dlg) {
        dlg = createImportDialog(document.body, { title: own ? t('Produktdaten auf Schema {to} anheben', { to }) : t('Schema anheben: {from} → {to}', { from, to }), file: { name }, steps: stepList });
        dlg.update({ cancellable: false });
      }
      lastSteps = snap.steps ?? lastSteps;
      const at = stepList.findIndex((x) => x.id === (snap.step ?? 'master'));
      if (at < 0) return;
      current = stepList[at].id;
      const upTo = snap.state === 'done' ? at + 1 : at;
      stepList.forEach((x, i) => dlg.set(x.id, i < upTo ? rowOf(x.id, snap.steps?.[x.id], true) : i === at ? rowOf(x.id, snap.steps?.[x.id], false) : { state: 'waiting' }));
    };
    let report = null;
    let failed = null;
    try { report = await api.projects.upgradeSchema(id, { to, onProgress: show }); } catch (e) { failed = e; }
    const d = P.data.get(id);
    if (d) { try { takeProject(d, await api.projects.get(id)); } catch { } }
    let listed = false;
    try { P.projects = await api.projects.list(); listed = true; noteCoverTags(P.projects); } catch { }
    if (failed) {
      const lost = failed.data?.code === 'jobNotFound';
      const now = P.projects.find((x) => x.id === id) ?? d?.project;
      const nowSchema = now?.etsSchema;
      if (lost && (own ? listed && now && !now.productsBehind : nowSchema !== from)) {
        const done = doneText(nowSchema);
        dlg?.finish(done);
        setStatus(done);
      } else {
      const text = failed.data?.code === 'schemaLatest' || failed.data?.code === 'alreadyEts6' ? t('Das Projekt hat schon das höchste Schema.') : lost ? t('Stand unbekannt – bitte das Schema in der Kachel prüfen.') : failed.message;
      if (dlg) {
        const step = failed.data?.step && stepList.some((x) => x.id === failed.data.step) ? failed.data.step : current;
        dlg.set(step, { state: 'error', text });
        dlg.finish(lost ? text : failed.data?.committed ? t('Der Vorgang wird beim nächsten Öffnen des Projekts abgeschlossen.') : t('Das Schema wurde nicht angehoben.'));
      }
      setStatus(text, failed);
      }
    } else {
      const lines = report?.report?.segments?.lines ?? 0;
      const cp = report?.checkpoint ? t('Checkpoint „{name}“ angelegt.', { name: reasonText(report.checkpoint.reason) }) : t('Kein neuer Checkpoint nötig.');
      const segs = report?.report?.segments ? ` ${tn(lines, '1 Linie hat ein Segment bekommen.', '{n} Linien haben Segmente bekommen.')}` : '';
      const done = `${doneText(report?.to ?? to)}${segs} ${cp}`;
      if (dlg) {
        for (const x of stepList) dlg.set(x.id, rowOf(x.id, lastSteps[x.id], true));
        dlg.finish(done);
      }
      setStatus(done);
    }
    if (ctx.view === 'projects') P.home?.update({ projects: P.projects, selected: P.homeSel, open: openIds() });
    if (d && !failed) { try { await reloadProject(id); } catch { } }
    else if (d && isActive(id)) { try { renderWindow(d); ctx.catalog.render(); syncTakeButton(); } catch { } }
    ctx.renderProps();
  }
  function dropData(id) {
    const d = P.data.get(id);
    if (!d) return;
    P.gone?.set(id, noteGone(d.gone ?? new Map(), d.project, {}));
    P.data.delete(id);
  }
  async function reloadProject(id, { locked = false } = {}) {
    if (!P.data.has(id)) return;
    if (locked) P.data.delete(id); else dropData(id);
    if (isActive(id)) await routeProjects(location.hash);
  }

  function ensureHome() {
    if (P.home) return;
    P.homeHost = el('section', 'project-home-host', { id: 'projects', hidden: '' });
    $('.shell-main').append(P.homeHost);
    P.home = createProjectHome(P.homeHost, {
      projects: [],
      open: openIds(),
      onSelect: (id) => { P.homeSel = id; ctx.renderProps(); },
      onOpen: openFromHome,
      onClose: closeFromHome,
      onNew: newProject,
      onRename: renameProject,
      onDelete: deleteProject,
      ...(RO ? {} : {
        onPassword: changePasswordFor,
        editBusy: async (id) => (await api.projects.editSession?.status?.(id))?.busy === true,
        onUnlock: unlockFromHome,
        onLock: lockFromHome,
        onDuplicate: duplicateProject,
        onArchive: (id) => setArchived(id, true),
        onUnarchive: (id) => setArchived(id, false),
        onSnapshotCreate: (id) => snapshotsFor(id, async (prj) => {
          if (!(await flushProject(prj.id))) { setStatus(flushFailedText(), 'hint'); return; }
          await P.snapshots.createManual(prj);
        }),
        onSnapshots: (id) => snapshotsFor(id, (prj) => P.snapshots.openProject(prj)),
        onUpgradeSchema: upgradeSchema,
        onShare: (id) => ensureTransfer().shareProject(P.projects.find((x) => x.id === id), { isOpen: (x) => P.open.some((o) => o.id === x) }),
      }),
      onImport: (files) => ensureTransfer().importFiles(files),
      onExport: (id) => ensureTransfer().exportProject(P.projects.find((x) => x.id === id), { isOpen: (x) => P.open.some((o) => o.id === x) }),
      coverSrc: (prj) => api.projects.cover(prj.id, prj.coverTag),
    });
    P.snapshots = RO ? null : createProjectSnapshots({
      api, setStatus, ask,
      beforeRestore: (id) => dropDeviceTabs(id, null, { forget: false }),
      afterRestore: async (id, { restored = true } = {}) => { if (restored) forgetHistory(id); await reloadProject(id); await refreshHome(); },
      onChanged: () => { if (ctx.view === 'projects') showHome(); },
    });
    ensureTransfer();
    const overlay = $('#drop-overlay');
    const text = overlay && [...overlay.childNodes].reverse().find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (text) {
      const catalogText = text.textContent;
      addEventListener('dragenter', () => {
        text.textContent = ctx.view === 'projects' ? ` ${t('ETS-Projektdatei (.knxproj) zum Import als neues Projekt ablegen')}` : catalogText;
      });
    }
  }

  const settingCharset = () => { const cs = loadSettings().charset; return isCharset(cs) && ETS_CHARSET_IDS.includes(cs) ? { charset: cs } : {}; };
  const charsetField = (p) => ({ key: 'charset', label: t('Zeichensatz'), kind: 'select', value: projectCharset(p, ETS_CHARSET_IDS.includes(loadSettings().charset) ? loadSettings().charset : undefined),
    options: CHARSETS.filter((o) => ETS_CHARSET_IDS.includes(o.value) || o.value === p?.charset).map((o) => ({ value: o.value, label: o.own ? o.label : t(o.label) })) });

  async function newProject() {
    let p = null;
    const v = await askForm({ title: t('Neues Projekt'), icon: 'plus-box-outline', okLabel: t('Anlegen'),
      onSubmit: async (x) => {
        p = await api.projects.create({ name: x.name, description: x.description, etsSchema: Number(x.etsSchema), ...settingCharset() });
        return '';
      },
      fields: [{ key: 'name', label: t('Name'), value: t('Neues Projekt'), required: true, maxLength: PROJECT_NAME_MAX }, { key: 'description', label: t('Beschreibung'), multiline: true },
        { key: 'etsSchema', label: t('ETS-Version'), type: 'select', value: String(ETS6_SCHEMA),
          options: NEW_PROJECT_SCHEMAS.map((n) => ({ value: String(n), label: schemaChoiceLabel(n, t) })) }] });
    if (!v || !p) return;
    setStatus(t('Projekt „{name}“ angelegt.', { name: p.name }));
    location.hash = `#/prj/${p.id}`;
  }

  async function renameProject(id) {
    let cur = P.projects.find((x) => x.id === id) ?? P.data.get(id)?.project;
    if (!cur) return;
    let opened = false;
    if (cur.locked) {
      if (!(await unlockFor(id, cur))) return;
      opened = true;
      try { cur = await api.projects.get(id); } catch (e) { setStatus(e.message, e); return; }
    }
    try {
      const v = await askForm({ title: t('Projekt umbenennen'), okLabel: t('Speichern'),
        fields: [{ key: 'name', label: t('Name'), value: cur.name, required: true, maxLength: PROJECT_NAME_MAX }, { key: 'description', label: t('Beschreibung'), value: commentPlain(cur.description), multiline: true }] });
      if (!v) return;
      const body = { ...v };
      if (commentText(v.description) === commentPlain(cur.description)) delete body.description;
      await patchProject(id, body);
    } finally {
      if (opened && !P.open.some((o) => o.id === id)) {
        try { await api.projects.lock(id); } catch { }
        if (ctx.view === 'projects') await showHome();
      }
    }
  }

  function claimProject(d) {
    d.refreshing = Promise.resolve();
    return (d.refreshReq = (d.refreshReq ?? 0) + 1);
  }
  async function applyProject(id, p, status = true) {
    const o = P.open.find((x) => x.id === id);
    if (o) { o.name = p.name; saveOpen(); }
    const d = P.data.get(id);
    if (d) { claimProject(d); takeProject(d, p); }
    const at = P.projects.findIndex((x) => x.id === id);
    if (at >= 0) P.projects[at] = { ...P.projects[at], tags: p.tags ?? [] };
    if (status) setStatus(t('Gespeichert.'));
    if (ctx.view === 'projects') await showHome();
    else { renderWindow(d); ctx.renderTabs(); ctx.renderProps(); }
  }
  async function patchProject(id, body) {
    try {
      const key = Object.keys(body)[0];
      await applyProject(id, await projectOp(api, {
        label: L(key === 'name' ? STEP_PROJECT_NAME : key === 'description' ? STEP_PROJECT_DESCRIPTION : STEP_PROJECT_PROPS),
        object: { kind: 'project', id: key ?? '', text: '' },
      }, () => api.projects.update(id, body)));
    } catch (e) {
      setStatus(e.message, e);
      sh.advancedInvalidate?.();
      const d = P.data.get(id);
      if (d && ctx.view !== 'projects') renderWindow(d);
      ctx.renderProps();
    }
  }

  function saveTags(id, tags, hint) {
    const job = tagJobs.get(id) ?? {};
    tagJobs.set(id, job);
    job.latest = tags;
    job.hint = hint;
    if (!job.running) runTagJob(id, job);
  }
  function tagRestoreFor(id, hint, failed) {
    const live = tagLive.get(id);
    const a = document.activeElement;
    const lost = !a || a === document.body || a === document.documentElement;
    let focus = hint?.focus === 'chip' ? { chip: hint.index } : 'text';
    if (!lost) focus = live?.element.contains(a) ? (live.focusState() ?? focus) : null;
    return { id, focus, draft: live?.draft || (failed && hint?.added ? hint.draft : ''), color: live?.color || '' };
  }
  async function runTagJob(id, job) {
    job.running = true;
    let confirmed = null;
    let error = null;
    try {
      await projectOp(api, { label: L(STEP_PROJECT_TAGS), object: { kind: 'project', id: 'tags', text: '' } }, async () => {
        for (;;) {
          const sent = job.latest;
          confirmed = await api.projects.update(id, { tags: sent });
          if (job.latest === sent) break;
        }
      });
    } catch (e) { error = e; }
    job.running = false;
    tagJobs.delete(id);
    const restore = tagRestoreFor(id, job.hint, !!error);
    tagRestore = restore;
    try {
      if (!error) await applyProject(id, confirmed);
      else {
        if (confirmed) await applyProject(id, confirmed, false);
        else ctx.renderProps();
        setStatus(error.message, error);
      }
    } finally { if (tagRestore === restore) tagRestore = null; }
  }

  const conflictShown = new Set();
  async function openFromHome(id) {
    const cur = P.projects.find((x) => x.id === id);
    if (cur?.archived) {
      if (await ask(t('Das Projekt „{name}“ liegt im Archiv und lässt sich nur ansehen. Aus dem Archiv holen, um es zu öffnen?', { name: cur.name }), { title: t('Aus dem Archiv holen'), icon: 'archive-arrow-up-outline', buttons: YES_NO_SAFE() })) await setArchived(id, false);
      return;
    }
    if (cur?.upgrading) { setStatus(t('Das Schema des Projekts wird gerade angehoben – bitte warten.'), 'hint'); return; }
    if (cur?.damaged) { setStatus(t('Projektdateien beschädigt – bitte eine Sicherung wiederherstellen oder neu importieren'), 'hint'); return; }
    if (cur?.journalConflict && !conflictShown.has(id)) { conflictShown.add(id); setStatus(t('Nicht übernommene Änderungen gefunden (das Änderungsprotokoll passte nicht zur Projektdatei). Sie sind gesichert in „{file}“ im Ordner knxproj des Projekts.', { file: cur.journalConflict }), 'note'); }
    location.hash = openHashOf(id);
  }
  async function setArchived(id, on) {
    ensureHome();
    const cur = P.projects.find((x) => x.id === id) ?? P.open.find((x) => x.id === id);
    if (!cur) return;
    let opened = false;
    if (P.projects.find((x) => x.id === id)?.locked) {
      if (!(await unlockFor(id, cur))) return;
      opened = !P.open.some((o) => o.id === id);
    }
    try {
      if (on) await dropDeviceTabs(id, null, { forget: false });
      await api.projects.update(id, { archived: on });
      if (on) forgetHistory(id);
      if (on) forgetNav(id);
      setStatus(on ? t('Projekt „{name}“ ins Archiv verschoben.', { name: cur.name }) : t('Projekt „{name}“ aus dem Archiv geholt.', { name: cur.name }));
      if (on && P.open.some((o) => o.id === id)) { await closeProject(id); opened = false; }
    } catch (e) { setStatus(t('Archivieren von „{name}“ fehlgeschlagen: {error}', { name: cur.name, error: e.message }), e); } finally {
      if (opened && !P.open.some((o) => o.id === id)) { try { await api.projects.lock(id); } catch { } }
      await showHome();
    }
  }

  const noteCoverTags = (list) => { for (const x of list ?? []) { P.coverTags.set(x.id, x.coverTag ?? null); P.enc.set(x.id, !!x.encrypted); } };
  let coverListing = null;
  function coverTagOf(id) {
    if (P.coverTags.has(id)) return P.coverTags.get(id);
    coverListing ??= api.projects.list().then((list) => {
      noteCoverTags(list);
      for (const x of P.data.keys()) if (!P.coverTags.has(x)) P.coverTags.set(x, null);
      if (!editingProps()) ctx.renderProps();
    }, () => { }).finally(() => { coverListing = null; });
    return null;
  }
  const coverField = (id) => {
    const tag = coverTagOf(id);
    return { key: 'cover', label: t('Bild'), kind: 'image', src: tag ? api.projects.cover(id, tag) : null, readonly: RO, busy: P.coverBusy === id,
      accept: COVER_ACCEPT, onPick: (file) => changeCover(id, file), onRemove: () => changeCover(id, null) };
  };
  async function changeCover(id, file) {
    if (P.coverBusy) return;
    let blob = null;
    if (file) {
      try { blob = await prepareCover(file); } catch (e) { setStatus(e instanceof CoverError ? t(e.text, e.params ?? undefined) : e.message, e); return; }
    }
    P.coverBusy = id;
    redrawCover(id);
    try {
      const r = await projectOp(api, { label: L(blob ? STEP_COVER_SET : STEP_COVER_REMOVED), object: { kind: 'cover', id: '', text: '' } }, () => (blob ? api.projects.setCover(id, blob) : api.projects.removeCover(id)));
      P.coverTags.set(id, r?.coverTag ?? null);
      setStatus(blob ? t('Projektbild gespeichert.') : t('Projektbild entfernt.'));
    } catch (e) { setStatus(e.message, e); }
    P.coverBusy = null;
    const d = P.data.get(id);
    if (d) {
      const req = claimProject(d);
      try { const p = await api.projects.get(id); if (req === d.refreshReq) takeProject(d, p); } catch { }
    }
    if (ctx.view === 'projects') await showHome();
    else redrawCover(id);
  }
  function redrawCover(id) {
    const d = P.data.get(id);
    if (d && ctx.view !== 'projects') renderWindow(d);
    ctx.renderProps();
  }

  async function duplicateProject(id) {
    ensureHome();
    const cur = P.projects.find((x) => x.id === id);
    if (!cur || cur.archived) return;
    const wasLocked = !!cur.locked;
    if (wasLocked && !(await unlockFor(id, { ...cur, unlockOnly: true }))) return;
    try {
      const copy = await api.projects.duplicate(id);
      P.homeSel = copy.id;
      setStatus(t('Projekt „{name}“ dupliziert: „{copy}“.', { name: cur.name, copy: copy.name }));
    } catch (e) { setStatus(t('Duplizieren von „{name}“ fehlgeschlagen: {error}', { name: cur.name, error: e.message }), e); } finally {
      if (wasLocked && !P.open.some((o) => o.id === id)) { try { await api.projects.lock(id); } catch { } }
    }
    await showHome();
  }

  async function deleteProject(id) {
    const cur = P.projects.find((x) => x.id === id);
    if (!cur) return;
    const onSave = RO || cur.damaged ? null : () => ensureTransfer().exportProject(cur, { isOpen: (x) => P.open.some((o) => o.id === x) });
    if (!(await askDeleteProject({ name: cur.name, onSave }))) return;
    if (!P.projects.some((x) => x.id === id)) { await showHome(); return; }
    await dropDeviceTabs(id, null, { forget: false });
    try {
      await api.projects.remove(id);
      forgetHistory(id);
      P.open = P.open.filter((o) => o.id !== id);
      P.unrestored = (P.unrestored ?? []).filter((x) => x !== id);
      P.data.delete(id);
      saveOpen();
      forgetPanes(id);
      forgetNav(id);
      setStatus(t('„{name}“ wurde gelöscht.', { name: cur.name }));
    } catch (e) { setStatus(e.message, e); }
    await showHome();
  }

  return { ensureTransfer, pickInput, unlockFor, schemaLine, hasTags, tagsField, refreshAfterProgram, dropData, reloadProject, ensureHome, settingCharset, charsetField, patchProject, noteCoverTags, coverTagOf, coverField };
}
