import { ApiError } from '../platform/api-client.js';
import { el } from './dom.js';
import { askForm } from './form-dialog.js';
import { createImportDialog, fmtSize } from './import-dialog.js';
import { askShare } from './share-dialog.js';
import { saveBlob } from './catalog-view.js';
import { t, tn, locale } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { probeKnxproj, probeKnxprojId } from '../core/knxproj-container.js';
import { messageBlocks } from './dialog.js';

export const isKnxproj = (f) => /\.knxproj$/i.test(f?.name ?? '');
const PASSWORD_CODES = new Set(['wrongPassword', 'passwordRequired']);
const REFUSED_CODES = new Set(['passwordMismatch', 'encryptionDowngrade', 'archived', 'projectExists']);
const UNLOCK_CODES = new Set(['wrongPassword', 'passwordRequired', 'throttle']);
export const isLocked = (e) => e instanceof ApiError && e.status === 423 && e.data?.code === 'locked';

async function inflateRaw(bytes) {
  const stream = new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }).pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function fileEncrypted(file) {
  try {
    const read = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
    const inflate = typeof DecompressionStream === 'function' ? inflateRaw : null;
    return (await probeKnxproj({ size: Number(file.size) || 0, read, inflate })).encrypted;
  } catch {
    return null;
  }
}

async function fileProjectId(file) {
  try {
    return await probeKnxprojId({ size: Number(file.size) || 0, read: async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()) });
  } catch {
    return null;
  }
}

const IMPORT_STEPS = [
  { id: 'upload', label: N_('Datei übertragen') },
  { id: 'decrypt', label: N_('Entschlüsseln und prüfen') },
  { id: 'read', label: N_('Projekt lesen') },
  { id: 'products', label: N_('Produktdaten übernehmen') },
  { id: 'structure', label: N_('Topologie, Gebäude, Gruppenadressen') },
  { id: 'devices', label: N_('Geräte und Parameterwerte') },
  { id: 'save', label: N_('Speichern') },
];
const OPEN_STEPS = [
  { id: 'decrypt', label: N_('Entschlüsseln und prüfen') },
  { id: 'read', label: N_('Projekt lesen') },
  { id: 'products', label: N_('Applikationen erfassen') },
  { id: 'structure', label: N_('Topologie, Gebäude, Gruppenadressen') },
];

const num = (v) => Number(v ?? 0).toLocaleString(locale());
function runningRow(id, s = {}) {
  const part = s.total > 0 ? Math.min(1, (s.done ?? 0) / s.total) : null;
  if (id === 'upload') return { state: 'running', progress: part ?? 0 };
  if (id === 'products' && s.total > 0) return { state: 'running', progress: part, text: tn(s.total, '{fertig} von 1 Applikation', '{fertig} von {gesamt} Applikationen', { fertig: num(s.done), gesamt: num(s.total) }) };
  if (id === 'devices' && s.total > 0) return { state: 'running', progress: part, text: tn(s.total, '{fertig} von 1 Gerät', '{fertig} von {gesamt} Geräten', { fertig: num(s.done), gesamt: num(s.total) }) };
  return { state: 'running' };
}
function doneRow(id, s = {}) {
  const i = s.info ?? {};
  if (id === 'upload' && s.total) return { state: 'ok', text: t('{groesse} übertragen', { groesse: fmtSize(s.total) }) };
  if (id === 'decrypt' && 'encrypted' in i) return { state: 'ok', text: i.encrypted ? t('Mit Passwort entschlüsselt') : t('Ohne Passwort') };
  if (id === 'products' && s.total != null) return { state: 'ok', text: t('Applikationen: {n}', { n: num(s.total) }) };
  if (id === 'structure' && 'groupAddresses' in i) return { state: 'ok', text: t('Linien: {linien} · Orte: {orte} · Gruppenadressen: {gas}', { linien: num(i.lines), orte: num(i.spaces), gas: num(i.groupAddresses) }) };
  if (id === 'devices' && s.total != null) return { state: 'ok', text: t('Geräte: {geraete} · Parameterwerte: {werte}', { geraete: num(s.total), werte: num(i.values) }) };
  return { state: 'ok' };
}

export function reportElement(report) {
  const c = report?.counts ?? {};
  const n = (v) => Number(v ?? 0).toLocaleString(locale());
  const devices = c.devicesWithoutApplication && c.parkedDevices
    ? t('{n}, davon {ohne} ohne Applikationsprogramm und {geparkt} geparkt (ohne physikalische Adresse)', { n: n(c.devices), ohne: n(c.devicesWithoutApplication), geparkt: n(c.parkedDevices) })
    : c.devicesWithoutApplication ? t('{n}, davon {ohne} ohne Applikationsprogramm', { n: n(c.devices), ohne: n(c.devicesWithoutApplication) })
      : c.parkedDevices ? t('{n}, davon {geparkt} geparkt (ohne physikalische Adresse)', { n: n(c.devices), geparkt: n(c.parkedDevices) })
        : n(c.devices);
  const counts = [
    [t('Geräte'), devices],
    [t('Applikationen im Projektkatalog'), n(c.applications)],
    [t('Bereiche'), n(c.areas)],
    [t('Linien'), n(c.lines)],
    [t('Orte im Gebäude'), n(c.spaces)],
    [t('Gruppenadressen'), t('{n} (in {haupt} Haupt- und {mittel} Mittelgruppen)', { n: n(c.groupAddresses), haupt: n(c.mainGroups), mittel: n(c.middleGroups) })],
    [t('Parameterwerte'), c.parameterValues ? t('{n} von {gesamt} übernommen', { n: n(c.appliedValues), gesamt: n(c.parameterValues) }) : n(0)],
    [t('Verknüpfungen mit Gruppenadressen'), n(c.links)],
    ...(c.functions !== undefined ? [[t('Funktionen'), c.functionGroupAddresses ? t('{n} (mit {gas} Zuordnungen zu Gruppenadressen)', { n: n(c.functions), gas: n(c.functionGroupAddresses) }) : n(c.functions)]] : []),
    ...(c.functionChannels ? [[t('Funktionen mit Gerätekanälen'), tn(c.functionChannels, '1 Verbindung', '{n} Verbindungen', { n: n(c.functionChannels) })]] : []),
    ...(c.trades !== undefined ? [[t('Gewerke'), n(c.trades)]] : []),
  ];
  const dl = el('dl', 'import-report-counts');
  for (const [k, v] of counts) dl.append(el('dt', '', { text: k }), el('dd', '', { text: v }));
  const section = (title, items, cls) => (items?.length
    ? el('section', `import-report-section ${cls}`, {}, el('h3', '', { text: `${title} (${n(items.length)})` }),
      el('ul', 'import-report-list', {}, ...items.map((m) => el('li', '', { text: m.message ?? m.text ?? '' }))))
    : null);
  return el('div', 'import-report', {},
    el('section', 'import-report-section', {}, el('h3', '', { text: t('Übernommen') }), dl),
    section(t('Warnungen'), report?.warnings, 'is-warnings'),
    section(t('Hinweise'), report?.infos, 'is-infos'),
    section(t('Nicht abgebildet – unverändert aufbewahrt'), report?.notMapped, 'is-not-mapped'),
    section(t('Produktdaten'), report?.productData, 'is-product-data'));
}

const EXPORT_STEPS = [
  { id: 'read', label: N_('Projekt lesen') },
  { id: 'project', label: N_('Projektdaten schreiben') },
  { id: 'products', label: N_('Produktdaten zusammenstellen') },
  { id: 'pack', label: N_('Verpacken und prüfen') },
];
const SHARE_STEPS = [
  { id: 'read', label: N_('Geräte und Topologie lesen') },
  { id: 'project', label: N_('Auszug schreiben') },
  { id: 'products', label: N_('Produktdaten zusammenstellen') },
  { id: 'pack', label: N_('Verpacken und prüfen') },
];
function exportRunningRow(id, s = {}) {
  const part = s.total > 0 ? Math.min(1, (s.done ?? 0) / s.total) : null;
  if (id === 'read' && s.total > 0) return { state: 'running', progress: part, text: tn(s.total, '{fertig} von 1 Gerät', '{fertig} von {gesamt} Geräten', { fertig: num(s.done), gesamt: num(s.total) }) };
  if (id === 'products' && s.total > 0) return { state: 'running', progress: part, text: tn(s.total, '{fertig} von 1 Produktdatei', '{fertig} von {gesamt} Produktdateien', { fertig: num(s.done), gesamt: num(s.total) }) };
  return { state: 'running' };
}
function exportDoneRow(id, s = {}) {
  if (id === 'read' && s.total != null) return { state: 'ok', text: t('Geräte: {n}', { n: num(s.total) }) };
  if (id === 'project' && s.info && 'encrypted' in s.info) return { state: 'ok', text: s.info.encrypted ? t('Mit Passwort verschlüsselt') : t('Ohne Passwort') };
  if (id === 'products' && s.total != null) return { state: 'ok', text: t('Produktdateien: {n}', { n: num(s.total) }) };
  return { state: 'ok' };
}
function createStepRun({ steps, fallbackStep = steps[0].id, runningRow, doneRow, getDlg, ensureDialog = null, keepInfo = true }) {
  const run = {
    current: steps[0].id,
    last: null,
    show(snap) {
      const at = steps.findIndex((x) => x.id === (snap.step ?? fallbackStep));
      if (at < 0) return;
      const dlg = getDlg() ?? ensureDialog?.();
      run.last = snap;
      run.current = steps[at].id;
      const upTo = snap.state === 'done' ? at + 1 : at;
      steps.forEach((x, i) => dlg.set(x.id, i < upTo ? doneRow(x.id, snap.steps?.[x.id]) : i === at ? runningRow(x.id, snap.steps?.[x.id]) : { state: 'waiting' }));
      dlg.update({ cancellable: snap.cancellable !== false });
    },
    resetRows() {
      const dlg = getDlg();
      for (const x of steps) dlg.set(x.id, { state: 'waiting' });
      dlg.update({ cancellable: true });
    },
    begin() {
      run.current = steps[0].id;
      run.last = null;
      getDlg().set(run.current, runningRow(run.current));
    },
    noteStep(e) {
      if (e instanceof ApiError && e.data?.step && steps.some((x) => x.id === e.data.step)) run.current = e.data.step;
    },
    stopAt(state, text) { getDlg().set(run.current, { state, ...(text && { text }) }); },
    end(state, text, finishText) {
      run.stopAt(state, text);
      getDlg().finish(finishText);
    },
    complete() {
      const dlg = getDlg();
      dlg.update({ cancellable: false });
      for (const x of steps) dlg.set(x.id, doneRow(x.id, keepInfo ? run.last?.steps?.[x.id] : undefined));
    },
  };
  return run;
}
function openStepDialog({ title, file, steps, abort }) {
  return createImportDialog(document.body, {
    title, file, steps: steps.map((x) => ({ id: x.id, label: t(x.label) })), cancelNote: t('Wird abgebrochen …'),
    onCancel: abort, onClose: abort,
  });
}
async function runExportDialog({ title, name, steps, start, cancelledText, failedText }) {
  let dlg = null;
  const ctrl = new AbortController();
  const run = createStepRun({
    steps, runningRow: exportRunningRow, doneRow: exportDoneRow, getDlg: () => dlg,
    ensureDialog: () => (dlg = openStepDialog({ title, file: { name }, steps, abort: () => ctrl.abort() })),
  });
  let res;
  try {
    res = await start({ onProgress: run.show, signal: ctrl.signal });
  } catch (e) {
    if (!dlg) throw e;
    run.noteStep(e);
    if ((e instanceof ApiError && e.data?.code === 'cancelled') || dlg.cancelled) {
      run.end('cancelled', undefined, cancelledText);
      await dlg.result;
      return { cancelled: true };
    }
    run.end('error', e.message, failedText);
    await dlg.result;
    return { failed: e };
  }
  if (dlg?.cancelled) {
    if (!dlg.closed) { run.end('cancelled', undefined, cancelledText); await dlg.result; }
    return { cancelled: true };
  }
  if (!dlg || dlg.closed) return { res };
  run.complete();
  return { res, dlg };
}
function exportSummary(text, intro, notes) {
  if (!notes.length) return text;
  return el('div', 'import-report', {}, el('p', '', { text }),
    el('section', 'import-report-section is-warnings', {}, el('h3', '', { text: intro }), el('ul', 'import-report-list', {}, ...notes.map((n) => el('li', '', { text: n })))));
}

export function createProjectTransfer({ api, setStatus, ask, onImported, onOpen, mode = 'import', beforeSend = null, closeForExport = null, isOpen = () => false, beforeOverwrite = null, afterOverwrite = null }) {
  const opening = mode === 'open';
  let running = false;

  const steps = opening ? OPEN_STEPS : IMPORT_STEPS;
  const title = () => (opening ? t('Projekt öffnen') : t('Projekt importieren'));

  const whenText = (iso) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' }) : '–');
  async function chooseExisting(file) {
    if (opening || typeof api.projects?.list !== 'function') return { choice: {} };
    const etsId = await fileProjectId(file);
    if (!etsId) return { choice: {} };
    let matches = [];
    try {
      matches = (await api.projects.list()).filter((x) => String(x.etsProjectId ?? '').toUpperCase() === etsId)
        .sort((a, b) => String(b.modified ?? '').localeCompare(String(a.modified ?? '')));
    } catch { return { choice: {} }; }
    if (!matches.length) return { choice: {} };
    const plainFile = (await fileEncrypted(file)) === false;
    const overwritable = matches.filter((m) => !m.archived && !(plainFile && m.encrypted));
    const blocks = [
      { head: matches.length === 1 ? t('Das vorhandene Projekt:') : t('Die vorhandenen Projekte:'), items: matches.map((m) => t('„{name}“ · Projekt-Id {id} · Geändert {geaendert}', { name: m.name, id: etsId, geaendert: whenText(m.modified) })), max: 8 },
      t('„Überschreiben“ ersetzt den Inhalt des Projekts durch die Datei; der bisherige Stand bleibt als Checkpoint erhalten. „Als Kopie importieren“ legt ein neues Projekt mit eigener Projekt-Id an.'),
      matches.some((m) => m.archived) ? t('Ein Projekt im Archiv lässt sich nicht überschreiben – bitte zuerst aus dem Archiv holen.') : null,
      plainFile && matches.some((m) => m.encrypted && !m.archived) ? t('Ein verschlüsseltes Projekt lässt sich nicht mit einer Datei ohne Passwort überschreiben.') : null,
    ];
    const pick = await ask(t('Die Datei „{datei}“ hat dieselbe Projekt-Id ({id}) wie ein Projekt im Editor.', { datei: file.name, id: etsId }), {
      title: t('Projekt importieren'), kind: overwritable.length ? 'danger' : 'warning', icon: 'alert-outline', content: messageBlocks(blocks),
      buttons: [
        ...(overwritable.length ? [{ label: t('Überschreiben'), value: 'overwrite' }] : []),
        { label: t('Als Kopie importieren'), value: 'copy' },
        { label: t('Abbrechen'), value: null, primary: true },
      ],
    });
    if (!pick) return { cancelled: true };
    if (pick === 'copy') return { choice: { mode: 'copy' } };
    let target = overwritable[0];
    if (overwritable.length > 1) {
      const v = await askForm({
        title: t('Projekt überschreiben'), icon: 'alert-outline', okLabel: t('Überschreiben'),
        fields: [{ key: 'target', label: t('Zu überschreibendes Projekt'), type: 'select', value: overwritable[0].id,
          options: overwritable.map((m) => ({ value: m.id, label: `${m.name} (${whenText(m.modified)})` })) }],
      });
      if (!v) return { cancelled: true };
      target = overwritable.find((m) => m.id === v.target) ?? overwritable[0];
    }
    let unlocked = false;
    if (target.locked) {
      if (!(await unlockProject({ id: target.id, name: target.name }))) return { cancelled: true };
      unlocked = !isOpen(target.id);
    }
    return { choice: { mode: 'overwrite', target: target.id }, unlocked };
  }

  async function importOne(file, { navigate = true } = {}) {
    let error = '';
    const existing = await chooseExisting(file);
    if (existing.cancelled) {
      setStatus(t('Import von „{datei}“ abgebrochen – es wurde nichts angelegt oder geändert.', { datei: file.name }));
      return { cancelled: true };
    }
    let choice = existing.choice;
    let overwriting = choice.mode === 'overwrite';
    let touched = false;
    let done = false;
    let overwritten = false;
    let relock = existing.unlocked ? choice.target : null;
    let needsPassword = (await fileEncrypted(file)) === true;
    let password = '';
    let dlg = null;
    let ctrl = null;
    const run = createStepRun({ steps, fallbackStep: 'decrypt', runningRow, doneRow, getDlg: () => dlg });
    try {
      for (;;) {
        if (needsPassword) {
          const v = await askForm({
            title: title(), icon: 'lock-outline', okLabel: opening ? t('Öffnen') : t('Importieren'),
            fields: [{ key: 'password', label: t('Projektpasswort'), type: 'password', required: true }],
            note: `${t('Datei: {datei}', { datei: file.name })}\n${opening
              ? t('Das Projekt ist passwortgeschützt. Das Passwort wird nicht gespeichert und muss bei jedem Öffnen neu eingegeben werden. Das Projekt liegt nur im Arbeitsspeicher – Änderungen werden nicht im Browser gespeichert.')
              : t('Das Projekt ist passwortgeschützt. Das Passwort wird nicht gespeichert und muss bei jedem Import neu eingegeben werden.')}`,
            error,
          });
          if (!v) return { cancelled: true };
          password = v.password;
          needsPassword = false;
        }
        if (!dlg || dlg.closed) {
          dlg = openStepDialog({ title: title(), file: { name: file.name, size: file.size }, steps, abort: () => ctrl?.abort() });
        } else {
          run.resetRows();
        }
        ctrl = new AbortController();
        run.begin();
        let res;
        let sent = false;
        try {
          if (overwriting && !touched) {
            touched = true;
            await beforeOverwrite?.(choice.target);
          }
          sent = true;
          res = await api.projects.import(file, { password, onProgress: run.show, signal: ctrl.signal, ...(choice.mode && { mode: choice.mode, ...(overwriting && { target: choice.target }) }) });
        } catch (e) {
          const code = e instanceof ApiError ? e.data?.code : null;
          const committed = e instanceof ApiError && e.data?.committed === true;
          if (overwriting) overwritten = sent && (committed || !(e instanceof ApiError) || e.status >= 500);
          run.noteStep(e);
          if (PASSWORD_CODES.has(code) && !dlg.closed && !dlg.cancelled) {
            run.current = 'decrypt';
            run.stopAt('error', e.message);
            error = e.message;
            needsPassword = true;
            continue;
          }
          if (((overwriting && REFUSED_CODES.has(code)) || (!choice.mode && code === 'projectExists')) && !dlg.closed && !dlg.cancelled) {
            run.stopAt('error', e.message);
            dlg.destroy();
            const again = await ask(`${e.message}\n\n${t('Stattdessen als Kopie importieren?')}`, {
              title: t('Projekt importieren'), kind: 'warning', icon: 'alert-outline',
              buttons: [{ label: t('Als Kopie importieren'), value: true }, { label: t('Abbrechen'), value: false, primary: true }],
            });
            if (again) {
              if (overwriting) await afterOverwrite?.(choice.target, { overwritten });
              if (relock && !isOpen(relock)) { try { await api.projects.lock(relock); } catch { } }
              relock = null;
              choice = { mode: 'copy' };
              overwriting = false;
              continue;
            }
            setStatus(t('Import von „{datei}“ abgebrochen – es wurde nichts angelegt oder geändert.', { datei: file.name }));
            return { cancelled: true };
          }
          if (code === 'cancelled' || dlg.cancelled) {
            run.end('cancelled', undefined, opening ? t('Abgebrochen – es wurde kein Projekt geöffnet.') : t('Abgebrochen – es wurde kein Projekt angelegt.'));
            setStatus(opening ? t('Öffnen von „{datei}“ abgebrochen.', { datei: file.name }) : t('Import von „{datei}“ abgebrochen – es wurde kein Projekt angelegt.', { datei: file.name }));
            await dlg.result;
            return { cancelled: true };
          }
          run.end('error', e.message, opening ? t('Das Projekt wurde nicht geöffnet.') : committed ? t('Das Überschreiben wurde übernommen; der Vorgang wird beim nächsten Öffnen des Projekts abgeschlossen.') : t('Es wurde kein Projekt angelegt.'));
          setStatus(opening ? t('„{datei}“ konnte nicht geöffnet werden: {error}', { datei: file.name, error: e.message })
            : t('Import von „{datei}“ fehlgeschlagen: {error}', { datei: file.name, error: e.message }), true);
          await dlg.result;
          return {};
        }
        const { project, report } = res;
        if (opening) {
          dlg.destroy();
          setStatus(tn(project.devices?.length ?? 0, 'Projekt „{name}“ geöffnet (1 Gerät) – nur im Arbeitsspeicher, nicht gespeichert.', 'Projekt „{name}“ geöffnet ({n} Geräte) – nur im Arbeitsspeicher, nicht gespeichert.', { name: project.name }));
          try { await onImported?.(project); } catch { }
          return { project };
        }
        run.complete();
        dlg.set('save', { state: 'ok', text: overwriting ? t('Projekt „{name}“ überschrieben', { name: project.name }) : t('Neues Projekt „{name}“ angelegt', { name: project.name }) });
        dlg.finish(reportElement(report));
        setStatus(overwriting ? t('Projekt „{name}“ überschrieben.', { name: project.name }) : t('Projekt „{name}“ importiert.', { name: project.name }));
        if (overwriting) {
          done = true;
          overwritten = true;
          await afterOverwrite?.(project.id, { overwritten: true });
          if (relock && navigate === false && !isOpen(project.id)) { try { await api.projects.lock(project.id); } catch { } }
          relock = null;
        }
        try { await onImported?.(project); } catch { }
        await dlg.result;
        return { project };
      }
    } finally {
      if (dlg && !dlg.closed && !dlg.cancelled) { ctrl = null; dlg.destroy(); }
      if (overwriting && touched && !done) {
        try { await afterOverwrite?.(choice.target, { overwritten }); } catch { }
      }
      if (relock && !isOpen(relock)) { try { await api.projects.lock(relock); } catch { } }
    }
  }

  async function importFiles(files, { navigate = true } = {}) {
    const list = [...files].filter(isKnxproj);
    if (!list.length) { setStatus(opening ? t('Nur ETS-Projektdateien (.knxproj) können geöffnet werden.') : t('Nur ETS-Projektdateien (.knxproj) können als Projekt importiert werden.'), 'hint'); return null; }
    if (running) { setStatus(t('Es läuft bereits ein Import oder Export.'), 'hint'); return null; }
    running = true;
    let r = {};
    try {
      if (list.length > 1) {
        setStatus(opening ? t('Es kann nur eine Projektdatei geöffnet werden – geöffnet wird „{datei}“.', { datei: list[0].name })
          : t('Es kann nur eine Projektdatei auf einmal importiert werden – importiert wird „{datei}“.', { datei: list[0].name }), true);
      }
      r = await importOne(list[0], { navigate });
    } finally { running = false; }
    if (r.project && navigate !== false) onOpen?.(r.project.id);
    return r.project ?? null;
  }

  const unlocking = new Map();
  function unlockProject(prj) {
    if (unlocking.has(prj.id)) return unlocking.get(prj.id);
    const run = unlockProjectRun(prj).finally(() => { if (unlocking.get(prj.id) === run) unlocking.delete(prj.id); });
    unlocking.set(prj.id, run);
    return run;
  }
  async function unlockProjectRun(prj) {
    let error = '';
    for (;;) {
      const fields = [{ key: 'password', label: t('Projektpasswort'), type: 'password', required: true }];
      const note = prj.unlockOnly
        ? t('Das Projekt ist verschlüsselt gespeichert. Das Passwort wird nicht gespeichert; das Projekt bleibt entsperrt, bis es geschlossen oder der Server neu gestartet wird.')
        : t('Das Projekt ist verschlüsselt gespeichert. Das Passwort wird nicht gespeichert; es bleibt nur geöffnet, bis der Projekt-Reiter geschlossen wird.');
      const v = await askForm({
        title: prj.unlockOnly ? t('Projekt „{name}“ entsperren', { name: prj.name }) : t('Projekt „{name}“ öffnen', { name: prj.name }), icon: 'lock-outline', okLabel: prj.unlockOnly ? t('Entsperren') : t('Öffnen'), fields, error, note,
      });
      if (!v) return false;
      try {
        await api.projects.unlock(prj.id, { password: v.password });
        return true;
      } catch (e) {
        const code = e instanceof ApiError ? e.data?.code : null;
        if (!UNLOCK_CODES.has(code)) { setStatus(t('Projekt „{name}“ konnte nicht geöffnet werden: {error}', { name: prj.name, error: e.message }), e); return false; }
        error = e.message;
      }
    }
  }

  async function changePassword(prj, mode) {
    if (!prj || !['set', 'change', 'remove'].includes(mode)) return false;
    if (running) { setStatus(t('Es läuft bereits ein Import oder Export.'), 'hint'); return false; }
    running = true;
    try { return await changePasswordRun(prj, mode); } finally { running = false; }
  }
  async function changePasswordRun(prj, mode) {
    const title = mode === 'set' ? t('Passwort für Projekt „{name}“ festlegen', { name: prj.name })
      : mode === 'change' ? t('Passwort von Projekt „{name}“ ändern', { name: prj.name })
        : t('Passwort von Projekt „{name}“ entfernen', { name: prj.name });
    const note = mode === 'set'
      ? { text: t('Das Projekt wird verschlüsselt gespeichert und mit diesem Passwort exportiert. Das Passwort wird nicht gespeichert – ohne es lässt sich das Projekt nicht mehr öffnen.'), warn: true }
      : mode === 'change'
        ? t('Das Projekt wird mit dem neuen Passwort neu verschlüsselt und damit exportiert. Das Passwort wird nicht gespeichert.')
        : { text: t('Das Projekt wird danach unverschlüsselt gespeichert und unverschlüsselt exportiert.'), warn: true };
    const stepList = [
      { id: 'check', label: N_('Passwort prüfen') },
      { id: 'files', label: mode === 'set' ? N_('Dateien verschlüsseln') : mode === 'change' ? N_('Dateien neu verschlüsseln') : N_('Dateien entschlüsseln') },
      { id: 'finish', label: N_('Abschließen') },
    ];
    const rowOf = (id, s = {}, done) => {
      const text = id === 'files' && s.total > 0
        ? tn(s.total, '{fertig} von 1 Datei', '{fertig} von {gesamt} Dateien', { fertig: num(done ? s.total : s.done ?? 0), gesamt: num(s.total) })
        : undefined;
      if (done) return { state: 'ok', ...(text && { text }) };
      return { state: 'running', ...(text && { progress: Math.min(1, (s.done ?? 0) / s.total), text }) };
    };
    let dlg = null;
    let ctrl = null;
    const run = createStepRun({
      steps: stepList, runningRow: (id, s) => rowOf(id, s, false), doneRow: (id, s) => rowOf(id, s, true), getDlg: () => dlg, keepInfo: false,
    });
    let error = '';
    try {
      for (;;) {
        const fields = [];
        if (mode !== 'set') fields.push({ key: 'password', label: t('Aktuelles Passwort'), type: 'password', required: true });
        if (mode !== 'remove') fields.push({ key: 'next', label: t('Neues Passwort'), type: 'password', required: true, strength: true }, { key: 'repeat', label: t('Passwort wiederholen'), type: 'password', required: true });
        const v = await askForm({
          title, icon: mode === 'remove' ? 'lock-open-variant-outline' : 'lock-outline', fields, error, note,
          okLabel: mode === 'set' ? t('Festlegen') : mode === 'change' ? t('Ändern') : t('Entfernen'),
          validate: mode === 'remove' ? undefined : (x) => (x.next !== x.repeat ? t('Die Passwörter stimmen nicht überein.') : ''),
        });
        if (!v) return false;
        if (!dlg || dlg.closed) {
          dlg = openStepDialog({ title, file: { name: prj.name }, steps: stepList, abort: () => ctrl?.abort() });
        } else {
          run.resetRows();
        }
        ctrl = new AbortController();
        run.begin();
        try {
          await api.projects.setPassword(prj.id, { ...(mode !== 'set' && { password: v.password }), ...(mode !== 'remove' && { newPassword: v.next }) }, { onProgress: run.show, signal: ctrl.signal });
        } catch (e) {
          const code = e instanceof ApiError ? e.data?.code : null;
          run.noteStep(e);
          if ((code === 'wrongPassword' || code === 'throttle') && !dlg.closed && !dlg.cancelled) {
            dlg.set('check', { state: 'error', text: e.message });
            error = e.message;
            continue;
          }
          if (code === 'cancelled' || dlg.cancelled) {
            run.end('cancelled', undefined, t('Abgebrochen – das Passwort wurde nicht geändert.'));
            setStatus(t('Passwort von „{name}“ nicht geändert – abgebrochen.', { name: prj.name }));
            await dlg.result;
            return false;
          }
          run.end('error', e.message, run.current === 'finish' ? t('Der Vorgang wird beim nächsten Öffnen des Projekts abgeschlossen.') : t('Das Passwort wurde nicht geändert.'));
          setStatus(t('Passwort von „{name}“ konnte nicht geändert werden: {error}', { name: prj.name, error: e.message }), e);
          await dlg.result;
          return false;
        }
        run.complete();
        dlg.finish(mode === 'set' ? t('Das Passwort wurde festgelegt.') : mode === 'change' ? t('Das Passwort wurde geändert.') : t('Das Passwort wurde entfernt.'));
        setStatus(mode === 'set' ? t('Passwort für Projekt „{name}“ festgelegt.', { name: prj.name })
          : mode === 'change' ? t('Passwort von Projekt „{name}“ geändert.', { name: prj.name })
            : t('Passwort von Projekt „{name}“ entfernt.', { name: prj.name }));
        await dlg.result;
        return true;
      }
    } finally {
      if (dlg && !dlg.closed && !dlg.cancelled) { ctrl = null; dlg.destroy(); }
    }
  }

  async function sendReady(prj) {
    let ok = false;
    try { ok = await beforeSend(prj.id); } finally { if (!ok) running = false; }
    return ok;
  }

  async function exportProject(prj, { isOpen = () => false } = {}) {
    if (!prj) return;
    if (running) { setStatus(t('Es läuft bereits ein Import oder Export.'), 'hint'); return; }
    running = true;
    if (beforeSend && !(await sendReady(prj))) return;
    let opened = false;
    try {
      if (closeForExport && isOpen(prj.id)) {
        if (!(await closeForExport(prj))) return;
        setStatus(t('Projekt „{name}“ wurde zum Export geschlossen.', { name: prj.name }));
      }
      for (;;) {
        setStatus(t('Projekt „{name}“ wird exportiert …', { name: prj.name }));
        try {
          const run = await runExportDialog({
            title: t('Projekt exportieren'), name: prj.name, steps: EXPORT_STEPS,
            start: (opts) => api.projects.exportKnxproj(prj.id, opts),
            cancelledText: t('Abgebrochen – es wurde nichts exportiert.'), failedText: t('Das Projekt wurde nicht exportiert.'),
          });
          if (run.cancelled) { setStatus(t('Export von „{name}“ abgebrochen.', { name: prj.name })); return; }
          if (run.failed) { setStatus(t('Export von „{name}“ fehlgeschlagen: {error}', { name: prj.name, error: run.failed.message })); return; }
          const { blob, name } = run.res;
          saveBlob(blob, name);
          const done = t('Projekt „{name}“ exportiert: {datei}', { name: prj.name, datei: name });
          setStatus(done);
          if (run.dlg) {
            run.dlg.finish(done);
            await run.dlg.result;
          }
          return;
        } catch (e) {
          if (isLocked(e) && !opened) {
            if (!(await unlockProject({ ...prj, ...e.data }))) { setStatus(t('Export von „{name}“ abgebrochen.', { name: prj.name })); return; }
            opened = !isOpen(prj.id);
            continue;
          }
          if (e instanceof ApiError && (e.status === 501 || (e.status === 404 && !e.data?.error))) {
            setStatus(t('Der Export als .knxproj ist noch nicht verfügbar.'));
            await ask(t('Der Export als ETS-Projektdatei (.knxproj) ist in dieser Version noch nicht verfügbar.'), { title: t('Projekt exportieren'), icon: 'information-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
          } else setStatus(t('Export von „{name}“ fehlgeschlagen: {error}', { name: prj.name, error: e.message }), e);
          return;
        }
      }
    } finally {
      running = false;
      if (opened && !isOpen(prj.id)) { try { await api.projects.lock(prj.id); } catch { } }
    }
  }

  async function shareProject(prj, { isOpen = () => false } = {}) {
    if (!prj) return;
    if (running) { setStatus(t('Es läuft bereits ein Import oder Export.'), 'hint'); return; }
    running = true;
    if (beforeSend && !(await sendReady(prj))) return;
    let opened = false;
    try {
      let full = null;
      for (;;) {
        try { full = await api.projects.get(prj.id); break; } catch (e) {
          if (isLocked(e) && !opened) {
            if (!(await unlockProject({ ...prj, ...e.data }))) { setStatus(t('Teilen von „{name}“ abgebrochen.', { name: prj.name })); return; }
            opened = !isOpen(prj.id);
            continue;
          }
          setStatus(t('Teilen von „{name}“ fehlgeschlagen: {error}', { name: prj.name, error: e.message }), e);
          return;
        }
      }
      const pick = await askShare({ project: full });
      if (!pick) { setStatus(t('Teilen von „{name}“ abgebrochen.', { name: prj.name })); return; }
      setStatus(t('Projekt „{name}“ wird geteilt …', { name: prj.name }));
      try {
        const run = await runExportDialog({
          title: t('Projekt teilen'), name: prj.name, steps: SHARE_STEPS,
          start: (opts) => api.projects.shareKnxproj(prj.id, pick, opts),
          cancelledText: t('Abgebrochen – es wurde nichts geteilt.'), failedText: t('Das Projekt wurde nicht geteilt.'),
        });
        if (run.cancelled) { setStatus(t('Teilen von „{name}“ abgebrochen.', { name: prj.name })); return; }
        if (run.failed) { setStatus(t('Teilen von „{name}“ fehlgeschlagen: {error}', { name: prj.name, error: run.failed.message })); return; }
        const { blob, name, report } = run.res;
        saveBlob(blob, name);
        const hidden = [pick.omitNames && t('Gruppenadressnamen weggelassen'), pick.renumber && t('Gruppenadressen neu vergeben')].filter(Boolean);
        const done = t('Projekt „{name}“ geteilt: {datei}', { name: prj.name, datei: name }) + (hidden.length ? ' (' + hidden.join(', ') + ')' : '');
        setStatus(done);
        const notes = (report?.warnings ?? []).filter(Boolean);
        if (run.dlg) {
          run.dlg.finish(exportSummary(done, t('Die Datei ist fertig. Hinweise:'), notes));
          await run.dlg.result;
        } else if (notes.length) {
          await ask(t('Die Datei ist fertig. Hinweise:') + '\n\n' + notes.map((x) => `• ${x}`).join('\n'),
            { title: t('Projekt teilen'), icon: 'information-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
        }
      } catch (e) {
        setStatus(t('Teilen von „{name}“ fehlgeschlagen: {error}', { name: prj.name, error: e.message }), e);
      }
    } finally {
      running = false;
      if (opened && !isOpen(prj.id)) { try { await api.projects.lock(prj.id); } catch { } }
    }
  }

  return { importFiles, exportProject, shareProject, unlockProject, changePassword, busy: () => running };
}
