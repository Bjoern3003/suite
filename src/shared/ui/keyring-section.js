import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { askForm } from './form-dialog.js';
import { ask } from './dialog.js';
import { createKeyringDialog } from './keyring-dialog.js';
import { parseBackboneKey } from './backbone-key-dialog.js';
import { saveBlob } from './save-blob.js';
import { createToolMenu } from './tool-menu.js';
import { createToolbarFit } from './toolbar-fit.js';
import { createColumnTable } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';

const IMPORT_MAX_BYTES = 1024 * 1024;
const FILE_PASSWORD_MAX = 1024;
const IA = /^(\d|1[0-5])\.(\d|1[0-5])\.\d{1,3}$/;
const SECRET = /^[\x20-\x7E]{1,23}$/;
const isIa = (v) => IA.test(String(v ?? '').trim()) && Number(String(v).trim().split('.')[2]) <= 255;

const USER_OPTIONS = () => [
  { value: '1', label: t('Geräteverwaltung (1)') },
  ...Array.from({ length: 126 }, (_, i) => ({ value: String(i + 2), label: String(i + 2) })),
];

export function interfaceProblem(v) {
  if (!isIa(v.host)) return t('Die Individualadresse der Schnittstelle ist ungültig.');
  if (String(v.user) !== '1' && !isIa(v.tunnelIa)) return t('Die Tunneladresse fehlt oder ist ungültig.');
  if (!SECRET.test(String(v.password ?? ''))) return t('Das Passwort ist ungültig (1 bis 23 druckbare ASCII-Zeichen).');
  const code = String(v.authCode ?? '');
  if (code !== '' && !SECRET.test(code)) return t('Der Authentifizierungscode ist ungültig (1 bis 23 druckbare ASCII-Zeichen).');
  return '';
}

export function renderKeyringSection(ctx, { sectionHead }) {
  const api = () => ctx.config.api.keyring;
  const message = (e) => e?.message ?? String(e);
  const st = { s: null, error: '', busy: false };
  const body = el('div', 'settings-keyring-body');
  const menu = createToolMenu();
  let seq = 0;
  const ctxMenu = createContextMenu();
  let selected = null;
  let tbl = null;
  let sel = null;
  let removeBtn = null;
  let barFit = null;

  const bad = (e) => ctx.setStatus?.(message(e), true);
  const button = (action, icon, label, onClick, { title = '' } = {}) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, ...(title && { title }) }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };

  function captureFocus() {
    const a = document.activeElement;
    if (!a || !body.contains(a)) return null;
    const sel = a.dataset?.action ? `[data-action="${a.dataset.action}"]` : a.dataset?.field ? `[data-field="${a.dataset.field}"]` : null;
    const row = a.closest?.('[data-entry]');
    return sel ? (row ? `[data-entry="${row.dataset.entry}"] ${sel}` : sel) : null;
  }
  const restoreFocus = (sel) => { if (sel) body.querySelector(sel)?.focus?.(); };
  const setBusy = (busy) => { st.busy = busy; for (const c of body.querySelectorAll('button, input')) c.disabled = busy; };

  async function formLoop(makeOpts, action) {
    let error = '';
    let last = null;
    for (;;) {
      const v = await askForm({ ...makeOpts(last), error });
      if (!v) return false;
      try { await action(v); return true; } catch (e) { error = message(e); last = v; }
    }
  }

  async function entryDialog({ title, okLabel, icon, fields, note = '', validate, action }) {
    const creating = !st.s?.exists;
    const plain = !!st.s?.exists && !st.s?.protected;
    let pwDone = false;
    const done = await formLoop((last) => ({
      title, okLabel, icon,
      fields: [
        ...fields(last),
        ...(creating ? [
          { key: 'kpw', label: t('Passwort des Schlüsselbunds (neu, optional)'), type: 'password', value: last?.kpw ?? '', strength: true },
          { key: 'kpw2', label: t('Passwort des Schlüsselbunds wiederholen'), type: 'password', value: last?.kpw2 ?? '' },
        ] : []),
      ],
      note: (v) => {
        const warn = plain || (creating && !v.kpw);
        const text = [note, warn ? t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.') : ''].filter(Boolean).join(' ');
        return warn ? { text, warn: true } : text;
      },
      validate: (v) => validate?.(v) || (creating && v.kpw !== v.kpw2 ? t('Die beiden neuen Passwörter sind nicht gleich.') : ''),
    }), async (v) => {
      if (creating && v.kpw && !pwDone) { await api().setPassword(undefined, v.kpw); pwDone = true; }
      await action(v);
    });
    return { done, changed: pwDone };
  }

  async function refresh({ keepError = false, focus = captureFocus(), quiet = false } = {}) {
    const mine = ++seq;
    let next = null;
    let failure = '';
    try { next = await api().state(); } catch (e) { failure = message(e); }
    if (mine !== seq) return;
    if (quiet) {
      if (!next || JSON.stringify(next) === JSON.stringify(st.s)) return;
      st.s = next;
    } else if (next) { st.s = next; if (!keepError) st.error = ''; } else st.error = failure;
    draw(focus);
  }
  async function run(fn, { focus = captureFocus(), focusOnError = null } = {}) {
    let failed = false;
    st.error = '';
    setBusy(true);
    try { await fn(); } catch (e) { failed = true; st.error = message(e); bad(e); }
    st.busy = false;
    await refresh({ keepError: failed, focus: failed && focusOnError ? focusOnError : focus });
  }

  function stateBlock(s) {
    const notes = [];
    if (s.damaged) notes.push(el('p', 'settings-hint is-error', { 'data-state': 'damaged', text: t('Die Schlüsselbund-Datei ist beschädigt und lässt sich nicht lesen.') }));
    else if (!s.exists) notes.push(el('p', 'settings-hint', { 'data-state': 'none', text: t('Es gibt noch keinen Schlüsselbund. Er entsteht mit dem ersten Eintrag.') }));
    else if (s.protected) notes.push(el('p', 'settings-hint', { 'data-state': s.locked ? 'locked' : 'unlocked', text: s.locked ? t('Der Schlüsselbund ist mit einem Passwort geschützt und gesperrt.') : t('Der Schlüsselbund ist mit einem Passwort geschützt und entsperrt.') }));
    else notes.push(el('p', 'settings-hint is-warning', { 'data-state': 'plain', text: t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.') }));
    if (s.restoredFromBak) notes.push(el('p', 'settings-hint is-warning', { 'data-state': 'restored', text: t('Die Schlüsselbund-Datei war beschädigt, der Stand stammt aus der Sicherung. Die nächste Änderung ersetzt die Datei.') }));
    return notes;
  }

  function unlockBlock() {
    const input = el('input', 'project-input settings-keyring-password', { type: 'password', 'data-field': 'unlock-password', 'aria-label': t('Passwort des Schlüsselbunds'), placeholder: t('Passwort des Schlüsselbunds'), spellcheck: 'false', ...NO_AUTOFILL });
    const go = async () => {
      if (!input.value || st.busy) return;
      await run(() => api().unlock(input.value), { focusOnError: '[data-field="unlock-password"]' });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return el('div', 'settings-keyring-unlock', {}, input, button('unlock', 'lock-open-outline', t('Entsperren'), go));
  }

  const yesNo = (v) => (v ? t('ja') : t('nein'));
  function entries(s) {
    const rows = [];
    if (s.backbone) {
      rows.push({ id: 'backbone', icon: 'shield-key-outline', name: t('Backbone Key'), kind: t('Backbone Key'), address: s.backbone.multicast ?? '', user: '', password: s.backbone.hasKey ? t('Key gesetzt') : t('Kein Key'), authCode: '' });
    }
    for (const i of s.interfaces ?? []) {
      const management = i.user === 1;
      rows.push({
        id: i.id, icon: management ? 'wrench-outline' : 'ethernet-cable', name: i.host,
        kind: management ? t('Geräteverwaltung (Benutzer 1)') : t('Tunnel-Zugang'),
        address: management ? '' : i.tunnelIa ?? '?', user: String(i.user), password: yesNo(i.hasPassword), authCode: yesNo(i.hasAuthCode),
      });
    }
    return rows;
  }

  function menuButton(action, icon, label, title, items) {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, 'aria-haspopup': 'menu', 'aria-expanded': 'false', title },
      el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }), el('span', 'mdi mdi-chevron-down'));
    b.addEventListener('click', () => menu.open({ anchor: b, owner: b, focus: true, items, onPick: (kind) => items.find((i) => i.kind === kind)?.run() }));
    return b;
  }
  const addMenuButton = () => menuButton('add', 'plus', t('Anlegen'), t('Zugang oder Backbone Key anlegen'), [
    { kind: 'add-interface', action: 'add-interface', icon: 'ethernet-cable', label: t('Tunnel-Zugang'), title: t('Tunnel-Zugang hinzufügen'), run: addInterface },
    { kind: 'set-backbone', action: 'set-backbone', icon: 'shield-key-outline', label: t('Backbone Key'), title: t('Backbone Key setzen'), run: setBackbone },
  ]);
  const passwordMenuButton = (s) => menuButton('password-menu', 'lock-outline', t('Passwort'), t('Passwort des Schlüsselbunds'), s.protected ? [
    { kind: 'password', action: 'password', icon: 'lock-reset', label: t('Passwort ändern'), run: changePassword },
    { kind: 'remove-password', action: 'remove-password', icon: 'lock-open-variant-outline', label: t('Passwort entfernen'), run: removePassword },
    { kind: 'lock', action: 'lock', icon: 'lock-outline', label: t('Sperren'), run: () => run(() => api().lock()) },
  ] : [
    { kind: 'password', action: 'password', icon: 'lock-outline', label: t('Passwort setzen'), run: changePassword },
  ]);

  function draw(focus = captureFocus()) {
    menu.close();
    teardownTable();
    barFit?.destroy();
    barFit = null;
    const s = st.s;
    if (!s) {
      body.replaceChildren(st.error ? el('p', 'settings-hint is-error', { text: st.error }) : el('p', 'settings-hint', { 'data-empty': 'keyring', text: t('Schlüsselbund wird gelesen …') }));
      return;
    }
    const parts = [...stateBlock(s)];
    if (st.error) parts.push(el('p', 'settings-hint is-error', { role: 'alert', 'data-error': 'keyring', text: st.error }));
    if (s.damaged) {
      parts.push(el('div', 'settings-keyring-actions', {}, button('reset', 'lock-reset', t('Neu beginnen'), reset)));
    } else if (s.locked) {
      parts.push(unlockBlock());
    } else {
      const rows = entries(s);
      const importInput = el('input', '', { type: 'file', accept: '.knxkeys', hidden: '', 'data-action': 'import-file' });
      importInput.addEventListener('change', () => { const f = importInput.files?.[0]; importInput.value = ''; if (f) importFile(f); });
      const prio = (b, n) => { b.dataset.fitPrio = String(n); return b; };
      const toolbar = el('div', 'cat-toolbar', {},
        prio(addMenuButton(), 4),
        prio(removeBtn = button('remove-entry', 'delete-outline', t('Entfernen'), () => removeSelected()), 0),
        el('span', 'tool-sep'),
        prio(button('import', 'upload-outline', t('Importieren'), () => importInput.click(), { title: t('.knxkeys importieren') }), 2),
        prio(button('export', 'download-outline', t('Exportieren'), exportKeyring), 1),
        el('span', 'tool-sep'),
        prio(passwordMenuButton(s), 3),
        importInput);
      const bar = el('div', 'cat-top settings-keyring-bar', {}, toolbar);
      barFit = createToolbarFit(toolbar, { room: () => bar.clientWidth });
      parts.push(entryTable(rows, bar));
    }
    body.replaceChildren(...parts);
    restoreFocus(focus);
  }

  function teardownTable() { sel?.destroy(); tbl?.destroy(); sel = null; tbl = null; removeBtn = null; }
  const syncRemove = () => { if (removeBtn) removeBtn.disabled = st.busy || selected == null; };
  function entryTable(rows, bar) {
    if (selected != null && !rows.some((r) => r.id === selected)) selected = null;
    const box = el('div', 'settings-master-table');
    const config = () => ({
      simple: true, cls: 'data-table project-devices-table settings-master-cols', fitCells: true, lead: true,
      columns: [
        { key: 'name', title: t('Name'), sample: '1.1.250' },
        { key: 'kind', title: t('Art'), grow: 2, sample: t('Geräteverwaltung (Benutzer 1)') },
        { key: 'address', title: t('Adresse'), sample: '239.255.255.255' },
        { key: 'user', title: t('Benutzer'), sample: '127' },
        { key: 'password', title: t('Passwort'), sample: t('Key gesetzt') },
        { key: 'authCode', title: t('Authentifizierungscode'), sample: t('nein') },
      ],
      items: rows, emptyText: t('Noch keine Einträge.'), onChange: () => { tbl?.update(config()); sel?.sync(); }, defaultSort: { key: 'name', dir: 1 },
      value: (r, k) => (k === 'user' ? Number(r.user) || 0 : r[k]),
      row: (r) => ({
        tr: el('tr', r.id === selected ? 'selected' : '', { 'data-entry': r.id, tabindex: '-1' }),
        lead: el('span', `mdi mdi-${r.icon}`, { 'aria-hidden': 'true' }),
        cells: { name: r.name, kind: r.kind, address: r.address, user: r.user, password: r.password, authCode: r.authCode },
      }),
    });
    tbl = createColumnTable(box, config());
    const nameOf = (id) => rows.find((r) => r.id === id)?.name;
    const removeById = (id) => { const n = nameOf(id); if (n != null && !st.busy) removeEntry(id, n); };
    const openMenu = (e) => ctxMenu.open([{ action: 'remove', icon: 'delete-outline', label: t('Entfernen'), shortcut: 'delete' }], e.clientX, e.clientY, () => removeSelected(), { target: e.target });
    sel = createTableSelection(box, {
      attr: 'data-entry', multi: false,
      onChange: ({ active }) => { selected = active; syncRemove(); },
      onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
      keyHandlers: { onDelete: () => { if (selected != null) removeById(selected); } },
    });
    if (selected != null) sel.set({ ids: [selected], active: selected, anchor: selected });
    sel.sync();
    syncRemove();
    return el('div', 'settings-master-list', {}, bar, box);
  }
  function removeSelected() { const r = selected == null ? null : st.s && entries(st.s).find((x) => x.id === selected); if (r && !st.busy) removeEntry(r.id, r.name); }

  async function addInterface() {
    const focus = captureFocus();
    const { done, changed } = await entryDialog({
      title: t('Tunnel-Zugang hinzufügen'), okLabel: t('Hinzufügen'), icon: 'key-plus',
      fields: (last) => [
        { key: 'host', label: t('Individualadresse der Schnittstelle'), value: last?.host ?? '', required: true, placeholder: '1.1.250' },
        { key: 'user', label: t('Benutzer'), type: 'select', options: USER_OPTIONS(), value: last?.user ?? '2' },
        { key: 'tunnelIa', label: t('Tunneladresse'), value: last?.tunnelIa ?? '', placeholder: '1.1.251' },
        { key: 'password', label: t('Passwort'), type: 'password', value: last?.password ?? '', required: true },
        { key: 'authCode', label: t('Authentifizierungscode (optional)'), type: 'password', value: last?.authCode ?? '' },
      ],
      note: t('Die Tunneladresse gilt für Benutzer ab 2; bei „Geräteverwaltung (1)“ wird sie nicht gebraucht. Passwort und Authentifizierungscode: 1 bis 23 druckbare ASCII-Zeichen.'),
      validate: interfaceProblem,
      action: (v) => api().addInterface({ host: v.host.trim(), user: Number(v.user), tunnelIa: v.tunnelIa.trim(), password: v.password, authCode: v.authCode }),
    });
    if (done || changed) await refresh({ focus });
  }

  async function setBackbone() {
    const focus = captureFocus();
    const { done, changed } = await entryDialog({
      title: t('Backbone Key setzen'), okLabel: t('Übernehmen'), icon: 'shield-key-outline',
      fields: (last) => [{ key: 'key', label: t('Backbone Key (32 Hex-Zeichen)'), value: last?.key ?? '', required: true, hex: 16 }],
      note: st.s?.backbone ? t('Der vorhandene Backbone Key wird ersetzt.') : '',
      validate: (v) => (parseBackboneKey(v.key) ? '' : t('Der Backbone Key ist ungültig (32 Hexadezimalzeichen oder 16 Byte).')),
      action: (v) => api().setBackbone(parseBackboneKey(v.key)),
    });
    if (done || changed) await refresh({ focus });
  }

  async function removeEntry(id, name) {
    const focus = captureFocus();
    const yes = await ask(t('Eintrag „{name}“ aus dem Schlüsselbund entfernen?', { name }), { title: t('Eintrag entfernen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Entfernen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] });
    if (!yes) return;
    await run(() => api().remove(id), { focus });
  }

  async function importFile(file) {
    const focus = captureFocus();
    if (file.size > IMPORT_MAX_BYTES) {
      st.error = t('Die Datei ist zu groß (höchstens 1 MiB).');
      bad(new Error(st.error));
      draw(focus);
      return;
    }
    const { done, changed } = await entryDialog({
      title: t('.knxkeys importieren'), okLabel: t('Importieren'), icon: 'upload-outline',
      fields: (last) => [{ key: 'password', label: t('Passwort der Datei'), type: 'password', value: last?.password ?? '' }],
      note: t('Datei: {name}. Vorhandene Zugänge mit gleicher Schnittstelle und gleichem Benutzer werden ersetzt.', { name: file.name ?? '' }),
      action: (v) => api().importFile(file, v.password),
    });
    if (done || changed) await refresh({ focus });
  }

  async function exportKeyring() {
    const focus = captureFocus();
    const withCurrent = !!st.s?.protected;
    let again = {};
    for (;;) {
      const answer = await createKeyringDialog(document.body, { withCurrent, ...again }).result;
      if (!answer) return;
      again = null;
      await run(async () => {
        if (answer.password.length > FILE_PASSWORD_MAX) throw new Error(t('Das Passwort des Schlüsselbunds ist zu lang (höchstens {max} Zeichen).', { max: FILE_PASSWORD_MAX }));
        try {
          const { blob, name } = await (withCurrent ? api().exportFile(answer.password, { protectedKeyring: true }) : api().exportFile(answer.password));
          saveBlob(blob, name);
        } catch (e) {
          if (!withCurrent || !['password', 'throttle'].includes(e?.data?.code)) throw e;
          again = { error: message(e), password: answer.password };
        }
      }, { focus });
      if (!again) return;
    }
  }

  async function changePassword() {
    const focus = captureFocus();
    const protectedNow = !!st.s?.protected;
    const done = await formLoop((last) => ({
      title: protectedNow ? t('Passwort des Schlüsselbunds ändern') : t('Passwort des Schlüsselbunds setzen'), okLabel: t('Speichern'), icon: 'lock-outline',
      fields: [
        ...(protectedNow ? [{ key: 'current', label: t('Aktuelles Passwort'), type: 'password', value: last?.current ?? '', required: true }] : []),
        { key: 'next', label: protectedNow ? t('Neues Passwort (leer = ohne Passwort)') : t('Neues Passwort'), type: 'password', value: last?.next ?? '', required: !protectedNow, strength: true },
        { key: 'again', label: t('Neues Passwort wiederholen'), type: 'password', value: last?.again ?? '' },
      ],
      note: (v) => (protectedNow && !v.next ? { text: t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.'), warn: true } : ''),
      validate: (v) => (v.next !== v.again ? t('Die beiden neuen Passwörter sind nicht gleich.') : ''),
    }), (v) => api().setPassword(protectedNow ? v.current : undefined, v.next));
    if (!done) return;
    await refresh({ focus });
  }

  async function removePassword() {
    const focus = captureFocus();
    const done = await formLoop((last) => ({
      title: t('Passwort des Schlüsselbunds entfernen'), okLabel: t('Passwort entfernen'), icon: 'alert-outline',
      fields: [{ key: 'current', label: t('Aktuelles Passwort'), type: 'password', value: last?.current ?? '', required: true }],
      note: { text: t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.'), warn: true },
    }), (v) => api().setPassword(v.current, ''));
    if (!done) return;
    await refresh({ focus });
  }

  async function reset() {
    const focus = captureFocus();
    const yes = await ask(t('Die beschädigte Datei wird zur Seite gelegt (nicht gelöscht), danach beginnt ein leerer Schlüsselbund. Neu beginnen?'),
      { title: t('Neu beginnen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Neu beginnen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] });
    if (!yes) return;
    await run(() => api().reset(), { focus });
  }

  draw();
  refresh();
  const root = el('section', 'settings-section settings-keyring', { 'data-section': 'keyring' },
    sectionHead('key-chain-variant', t('Schlüsselbund')),
    el('p', 'settings-hint', { 'data-hint': 'intro', text: t('Der Schlüsselbund ermöglicht gesicherte Verbindungen (KNX IP Secure), auch ohne das passende Projekt. Ist es gewählt, werden dessen Zugangsdaten und Backbone Key genutzt. Passwörter und Schlüssel werden nie angezeigt.') }),
    body);
  const ctl = new AbortController();
  ctl.signal.addEventListener('abort', () => { menu.destroy(); ctxMenu.destroy?.(); teardownTable(); barFit?.destroy(); barFit = null; });
  const reread = () => {
    if (!root.isConnected) { ctl.abort(); return; }
    if (root.closest('[hidden]')) return;
    if (!st.busy) refresh({ quiet: true });
  };
  const onVisible = () => { if (!document.hidden) reread(); };
  document.addEventListener('visibilitychange', onVisible, { signal: ctl.signal });
  window.addEventListener('focus', reread, { signal: ctl.signal });
  return root;
}
