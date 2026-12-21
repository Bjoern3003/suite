import { el } from './dom.js';
import { t, tn, locale } from './i18n.js';
import { createTasksPage } from './project-advanced-tasks.js';
import { emptyNote } from './props-panel.js';
import { renderSecurityPage } from './project-advanced-security.js';
import { createAttachmentsPage } from './project-advanced-attachments.js';
import { attachmentProps, attachmentPropsTabs } from './project-advanced-attachment-props.js';
import { createDialog } from './dialog.js';
import { saveBlob } from './catalog-view.js';
import { rootOf } from './project-kit.js';

export function createProjectAdvanced(sh) {
  const { ctx, P, RO } = sh;
  const { renderPane, renderBar } = sh;
  const { coverTagOf } = sh;
  const { projectSettingsGroups, todoApiOf } = sh;

  const built = new WeakMap();
  const attachments = new WeakMap();
  const live = new Set();
  const pages = new Set();
  let rev = 0;

  function attachState(d, onLoad = null) {
    if (!d?.id) return null;
    let st = attachments.get(d);
    if (!st) {
      st = { list: [], apps: [], waiters: new Set(), loading: true };
      attachments.set(d, st);
      const done = (list, apps) => {
        st.loading = false;
        st.list = Array.isArray(list) ? list : [];
        st.apps = Array.isArray(apps) ? apps : [];
        const w = [...st.waiters];
        st.waiters.clear();
        if (st.list.length) for (const fn of w) fn();
      };
      fetchAttachments(d.id).then(([list, apps]) => done(list, apps));
    }
    if (st.loading && onLoad) st.waiters.add(onLoad);
    return st;
  }
  const attachmentsOf = (d, onLoad = null) => attachState(d, onLoad)?.list ?? [];
  function fetchAttachments(id) {
    const api = sh.api?.projects;
    const safe = (fn) => (fn ? Promise.resolve().then(fn).catch(() => []) : Promise.resolve([]));
    return Promise.all([safe(api?.attachments && (() => api.attachments(id))), safe(api?.etsapps?.list && (() => api.etsapps.list(id)))]);
  }
  async function reloadAttachments(d) {
    const st = attachState(d);
    const [list, apps] = await fetchAttachments(d.id);
    st.list = Array.isArray(list) ? list : [];
    st.apps = Array.isArray(apps) ? apps : [];
    for (const host of [...pages]) {
      const b = built.get(host);
      if (!host.isConnected || !b?.attach) { pages.delete(host); continue; }
      if (b.project === d.id) b.attach.update({ list: st.list, selected: b.x.attachSel ?? null });
    }
    ctx.renderProps();
  }

  const items = (d = null, onLoad = null) => [
    { id: 'settings', icon: 'cog-outline', title: t('Projektdetails') },
    ...(RO ? [] : [{ id: 'security', icon: 'shield-lock-outline', title: t('Sicherheit') }]),
    { id: 'tasks', icon: 'clipboard-check-outline', title: t('Aufgaben') },
    ...(!RO || attachmentsOf(d, onLoad).length ? [{ id: 'attachments', icon: 'paperclip', title: t('Anhänge') }] : []),
  ];

  async function downloadAttachment(d, name) {
    try {
      const { blob, name: file } = await sh.api.projects.attachmentFile(d.id, name);
      saveBlob(blob, file || name);
    } catch (e) { sh.setStatus(e.message, e); }
  }
  const askOverwrite = (name, more) => createDialog(document.body, {
    title: t('Anhang überschreiben'), icon: 'alert-outline', text: t('„{name}“ existiert bereits. Überschreiben?', { name }),
    buttons: [
      { label: t('Überschreiben'), value: 'one', danger: true },
      ...(more ? [{ label: t('Alle überschreiben'), value: 'all', danger: true }] : []),
      { label: t('Abbrechen'), value: null, primary: true, cancel: true },
    ],
  }).result;
  async function addAttachments(d, x, files) {
    const st = attachState(d);
    const known = new Set((st?.list ?? []).map((a) => a.name.toLowerCase()));
    const conflicts = files.filter((f) => known.has(f.name.toLowerCase())).length;
    let all = false;
    let seen = 0;
    let done = 0;
    let last = null;
    for (const f of files) {
      let overwrite = false;
      if (known.has(f.name.toLowerCase())) {
        seen += 1;
        if (!all) {
          const answer = await askOverwrite(f.name, conflicts - seen > 0);
          if (!answer) continue;
          if (answer === 'all') all = true;
        }
        overwrite = true;
      }
      try {
        const r = await sh.api.projects.addAttachment(d.id, f, { overwrite });
        known.add(f.name.toLowerCase());
        last = r?.attachment?.name ?? f.name;
        done += 1;
      } catch (e) { sh.setStatus(e.message, e); }
    }
    if (!done) return;
    x.attachSel = last;
    sh.setStatus(tn(done, '1 Datei angehängt.', '{n} Dateien angehängt.'));
    await reloadAttachments(d);
  }
  async function removeAttachment(d, x, name) {
    const ok = await createDialog(document.body, {
      title: t('Anhang entfernen'), icon: 'delete-outline', text: t('Anhang „{name}“ aus dem Projekt entfernen?', { name }),
      buttons: [{ label: t('Entfernen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true, cancel: true }],
    }).result;
    if (!ok) return;
    try {
      await sh.api.projects.removeAttachment(d.id, name);
      sh.setStatus(t('Anhang entfernt.'));
      if (x.attachSel === name) x.attachSel = null;
    } catch (e) { sh.setStatus(e.message, e); return; }
    await reloadAttachments(d);
  }
  async function commentAttachment(d, name, comment) {
    try {
      await sh.api.projects.attachmentComment(d.id, name, comment);
    } catch (e) { sh.setStatus(e.message, e); }
    await reloadAttachments(d);
  }

  function advancedAttachment(x) {
    if (!x || x.panel !== 'advanced' || pageOf(x) !== 'attachments' || !x.attachSel) return null;
    const d = rootOf(x);
    return attachmentsOf(d).find((a) => a.name === x.attachSel) ?? null;
  }
  const advancedAttachmentTabs = () => attachmentPropsTabs();
  function advancedAttachmentProps(x) {
    const a = advancedAttachment(x);
    const d = rootOf(x);
    const st = attachState(d);
    const app = a?.kind === 'etsApp' ? (st?.apps ?? []).find((e) => String(e.file ?? '').toLowerCase() === a.name.toLowerCase()) ?? null : null;
    return attachmentProps({
      attachment: a, app, devices: d.project?.devices ?? [], readonly: RO || sh.frozen(d),
      iconSrc: (e) => sh.api.projects.etsapps.icon(d.id, e.id),
      onComment: (text) => commentAttachment(d, a.name, text),
      onDevice: (dv) => sh.nav(d, { kind: 'dev', dev: dv.id }),
      renderSettings: sh.renderSettings,
    });
  }
  const pageOf = (x) => (items(rootOf(x)).some((i) => i.id === x.advPage) ? x.advPage : 'settings');

  const settingsKey = (d) => {
    const p = d.project;
    return JSON.stringify([rev, locale(), coverTagOf(d.id), P.coverBusy === d.id, p.name, p.description, p.projectNumber, p.contractNumber, p.projectStart, p.projectEnd, p.projectType, p.status,
      p.tags, p.modified, p.created, p.charset, p.groupAddressStyle, p.archivedVersion, p.devices?.length, p.etsSchema, sh.frozen(d)]);
  };

  const card = (cls, icon, title, body, action = null) => el('section', `settings-section ${cls}`, {},
    el('header', 'settings-section-head', {}, el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('h3', 'settings-section-title', { text: title }), action), body);
  const page = (id, ...nodes) => el('div', 'settings-page project-adv-page', { 'data-page': id }, ...nodes);
  const tablePage = (id, node) => el('div', 'project-adv-page is-table', { 'data-page': id }, node);

  function dispose(host) {
    const st = built.get(host);
    st?.todo?.destroy();
    st?.security?.destroy();
    st?.attach?.destroy();
    live.delete(host);
    pages.delete(host);
    built.delete(host);
    host.replaceChildren();
  }

  function renderSettings(d, host) {
    const key = settingsKey(d);
    const st = built.get(host);
    if (st?.page === 'settings' && st.key === key && st.project === d.id && host.firstChild) return;
    dispose(host);
    const boxes = projectSettingsGroups(d).map((g) => card(`project-adv-box project-adv-${g.id}`, g.icon, g.title, g.node));
    host.replaceChildren(page('settings', el('div', 'project-adv-grid', {}, ...boxes)));
    built.set(host, { page: 'settings', key, project: d.id });
  }

  function renderTasks(d, host) {
    const info = Array.isArray(d.project?.todos) ? todoApiOf(d) : null;
    if (!info) { dispose(host); host.replaceChildren(page('tasks', card('project-adv-tasks', 'clipboard-check-outline', t('Aufgaben'), emptyNote()))); return; }
    const st = built.get(host);
    if (st?.page === 'tasks' && st.project === d.id && st.todo && host.firstChild) { st.todo.update(info); return; }
    dispose(host);
    const todo = createTasksPage(info);
    host.replaceChildren(tablePage('tasks', todo.element));
    built.set(host, { page: 'tasks', project: d.id, todo });
    live.add(host);
  }

  function render(x, pg, host) {
    const d = rootOf(x);
    if (!d?.project) return;
    if (pg === 'tasks') renderTasks(d, host);
    else if (pg === 'attachments' && (!RO || attachmentsOf(d).length)) {
      const list = attachmentsOf(d);
      const st = built.get(host);
      const ro = RO || sh.frozen(d);
      if (st?.page === 'attachments' && st.project === d.id && st.x === x && st.ro === ro && host.firstChild) { st.attach.update({ list, selected: x.attachSel ?? null }); return; }
      dispose(host);
      if (x.attachSel && !list.some((a) => a.name === x.attachSel)) x.attachSel = null;
      const attach = createAttachmentsPage({
        list, readonly: ro, selected: x.attachSel ?? null,
        onSelect: (name) => { x.attachSel = name; sh.noteRegion?.(x, 'center'); ctx.renderProps(); },
        onDownload: (name) => downloadAttachment(d, name),
        onAdd: (files) => addAttachments(d, x, files),
        onRemove: (name) => removeAttachment(d, x, name),
      });
      host.replaceChildren(tablePage('attachments', attach.element));
      built.set(host, { page: 'attachments', project: d.id, attach, x, ro });
      pages.add(host);
      const ld = attachState(d);
      if (ld?.loading) ld.waiters.add(() => { if (built.get(host)?.attach === attach) attach.update({ list: ld.list, selected: x.attachSel ?? null }); });
    }
    else if (pg === 'security' && !RO) {
      const st = built.get(host);
      const ro = sh.frozen(d);
      if (st?.page === 'security' && st.project === d.id && st.ro === ro && host.firstChild) return;
      dispose(host);
      const security = renderSecurityPage({ d, api: sh.api, setStatus: sh.setStatus, renderProps: () => ctx.renderProps(), onProjectChanged: () => sh.renderWindow?.(d), readonly: ro });
      host.replaceChildren(tablePage('security', security.element));
      built.set(host, { page: 'security', project: d.id, security, ro });
    } else renderSettings(d, host);
  }

  function advancedProps(x) {
    return {
      advItems: items(rootOf(x), () => { if (rootOf(x)) { renderPane(x); renderBar(rootOf(x)); } }), advPage: pageOf(x),
      onAdvPage: (id) => {
        x.advPage = id;
        renderPane(x);
        renderBar(rootOf(x));
        if (x.attachSel) ctx.renderProps();
      },
      advRender: (pg, host) => render(x, pg, host),
      advDispose: (host) => dispose(host),
    };
  }
  function advancedCrumbs(x) {
    const it = items(rootOf(x)).find((i) => i.id === pageOf(x));
    return it ? [{ label: it.title, icon: it.icon }] : [];
  }
  function advancedChanged(id) {
    for (const host of [...live]) {
      const st = built.get(host);
      if (!host.isConnected) { st?.todo?.destroy(); live.delete(host); built.delete(host); continue; }
      if (!st || st.project !== id) continue;
      const d = P.data.get(id);
      if (d && Array.isArray(d.project?.todos)) st.todo.update(todoApiOf(d));
    }
  }
  const advancedInvalidate = () => { rev += 1; };

  return { advancedProps, advancedCrumbs, advancedChanged, advancedInvalidate, advancedAttachment, advancedAttachmentTabs, advancedAttachmentProps };
}
