import { saveBlob } from './catalog-view.js';
import { createReconstructDialog } from './reconstruct-dialog.js';
import { createProgressItem, setProgressStep } from './row-progress.js';
import { unlinkHints } from './reconstruct-run.js';
import { fmtSize } from './import-dialog.js';
import { N_ } from '../core/i18n.js';
import { t, tn, locale } from './i18n.js';
import { deviceCharset } from './settings-view.js';
import { deviceBusyText } from './device-busy-note.js';
import { etsVersion } from '../core/format.js';
import { appTitle, productName, sourceOf, fetchState, takeStored, syncModel, modelFor, SAVE_BLOCKED_MSG } from '../device/state.js';
import { buildOkxmem, okxmemJson, okxmemName, readOkxmem, okxmemMismatch, OkxmemError, OKXMEM_ERRORS } from '../core/memory-export.js';
import { importOkxmem } from '../core/reconstruct-memory.js';
import { importOkxmemInstances, readModel } from '../core/reconstruct-instances.js';
import { reconstructMode } from '../core/memory.js';
import { withCalcs } from '../platform/sandbox.js';

function fileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}

function download(data, name, type) {
  saveBlob(new Blob([data], { type }), name);
}

const tick = () => new Promise((res) => setTimeout(res, 0));

const hasMemory = (model) => !!model?.segments?.length || Object.values(model?.memParams ?? {}).some((m) => m.prop);

export function createMemoryTransfer(ctx) {
  const repaint = (st) => { const prev = ctx.S; ctx.S = st; try { ctx.render(true); } finally { ctx.S = prev; } };
  const num = (n) => Number(n).toLocaleString(locale());

  async function exportMemory(st) {
    if (!st?.model) return false;
    if (ctx.hasPending?.(st)) await ctx.commitPending(st);
    try {
      if (!hasMemory(st.model)) throw new Error(t('Diese Applikation beschreibt keine Speichersegmente.'));
      const file = buildOkxmem(st.model, st.values, { charset: deviceCharset(ctx, st).charset });
      const name = okxmemName(productName(st) || appTitle(st) || st.model.id, st.model.version);
      download(okxmemJson(file), name, 'application/json');
      ctx.setStatus(t('Speicherabbild gespeichert: {file}', { file: name }));
      return true;
    } catch (e) {
      ctx.setStatus(t('Speicherabbild konnte nicht gespeichert werden: {error}', { error: e?.message ?? String(e) }), true);
      return false;
    }
  }

  const appLine = (version, id) => t('Version {version} · {id}', { version: etsVersion(version), id });

  const STEPS = [{ id: 'read', label: N_('Datei lesen') }, { id: 'check', label: N_('Applikation prüfen') }, { id: 'compute', label: N_('Werte zurückrechnen') }, { id: 'apply', label: N_('Übernehmen') }];

  async function importMemoryFile(st, file) {
    if (!st?.model) return false;
    if (st.readonly) { ctx.setStatus(t('Dieses Gerät ist schreibgeschützt – Speicherabbild nicht übernommen.'), 'hint'); return false; }
    if (st.busy) { ctx.setStatus(deviceBusyText(st.busy), 'hint'); return false; }
    if (st.saveBlocked) { ctx.setStatus(t(SAVE_BLOCKED_MSG), true); return false; }
    if (ctx.hasPending?.(st)) await ctx.commitPending(st);
    const rep = { summary: '', error: '', note: '', hints: [], open: null };
    const item = createProgressItem(STEPS);
    const name = productName(st) || appTitle(st) || file?.name || '';
    const dlg = createReconstructDialog(document.body, {
      title: t('Rekonstruktion'), subtitle: file?.name ? `${file.name}${file.size != null ? ` · ${fmtSize(file.size)}` : ''}` : '', entries: [{ id: 'okxmem', name, item, report: () => rep }],
      cancelNote: t('Wird abgebrochen – es wird nichts übernommen …'),
    });
    const step = (id, state, text = '') => { setProgressStep(item, id, { state, text }); dlg.update(); };
    const fail = async (id, reason, { untouched = true } = {}) => {
      step(id, 'error', reason);
      rep.error = reason;
      if (untouched) rep.note = t('Das Gerät wurde nicht verändert.');
      dlg.cancellable(false);
      dlg.finish();
      ctx.setStatus(t('Speicherabbild nicht übernommen: {error}', { error: reason }));
      await dlg.result;
      return false;
    };
    const stop = async (id) => {
      step(id, 'cancelled');
      rep.note = t('Abgebrochen – das Gerät wurde nicht verändert.');
      dlg.cancellable(false);
      dlg.finish();
      await dlg.result;
      return false;
    };

    step('read', 'running');
    await tick();
    let img;
    try {
      img = readOkxmem(await fileBytes(file));
    } catch (e) {
      return fail('read', e instanceof OkxmemError ? t(OKXMEM_ERRORS[e.code], e.params) : t('Die Datei konnte nicht gelesen werden.'));
    }
    const parts = [...img.segments, ...img.properties];
    const bytes = parts.reduce((n, s) => n + s.size, 0);
    step('read', 'ok', `${tn(parts.length, '1 Segment', '{n} Segmente', { n: num(parts.length) })} · ${tn(bytes, '1 Byte', '{n} Byte', { n: num(bytes) })}`);
    if (dlg.cancelled) return stop('check');

    step('check', 'running');
    await tick();
    const inst = st.template ? (tpl, values) => modelFor(st, values) : undefined;
    const mismatch = okxmemMismatch(img, st.template ? readModel(st.template, st.values, { inst }) : st.model);
    if (mismatch) {
      const why = {
        app: t('Das Speicherabbild gehört zu einer anderen Applikation als das Gerät.'),
        version: t('Das Speicherabbild gehört zu einer anderen Version dieser Applikation.'),
        id: t('Gleiche Version, aber eine andere Fassung der Applikation (andere Applikations-Id).'),
        layout: t('Die Speicherbereiche der Datei passen nicht zum Aufbau der Applikation.'),
      };
      rep.note = [`${t('Speicherabbild')}: ${appLine(img.app.version, img.app.id)}`, `${t('Gerät')}: ${appLine(st.model.version, st.model.id)}`].join('\n');
      rep.hints.push(t('Übernommen wird nur bei gleicher Applikations-Id und gleicher Version.'));
      step('check', 'error', why[mismatch]);
      rep.error = why[mismatch];
      rep.note += `\n${t('Das Gerät wurde nicht verändert.')}`;
      dlg.cancellable(false);
      dlg.finish();
      ctx.setStatus(t('Speicherabbild nicht übernommen: {error}', { error: why[mismatch] }));
      await dlg.result;
      return false;
    }
    const mode = reconstructMode(st.model);
    const sameText = t('Gleiche Applikation, Version {version}', { version: etsVersion(st.model.version) });
    step('check', 'ok', mode === 'yes' ? `${sameText} · ${t('Applikation für Rekonstruktion vorgesehen')}` : sameText);
    if (mode === 'no') { rep.hints.push(t('Applikation laut Hersteller nicht rekonstruierbar')); dlg.update(); await tick(); }
    if (dlg.cancelled) return stop('check');
    const forced = mode === 'no';

    step('compute', 'running');
    await tick();
    const cs = deviceCharset(ctx, st);
    let res;
    try {
      res = await withCalcs(st.model, (calc) => (st.template
        ? importOkxmemInstances(st.template, img, { saved: st.values, charset: cs.charset, params: true, calc, inst })
        : importOkxmem(st.model, img, { saved: st.values, defaults: st.defaults, charset: cs.charset, params: true, calc })));
    } catch (e) {
      return fail('compute', t('Die Rückrechnung ist fehlgeschlagen: {error}', { error: e?.message ?? String(e) }));
    }
    const notTaken = res.unread + res.ambiguous + res.invalid;
    const warnings = [];
    if (forced) warnings.push(t('Parameter trotz fehlender Rekonstruierbarkeit übernommen – vom Hersteller nicht vorgesehen'));
    if (res.unstable) warnings.push(t('Zuordnung der Werte zu den aktiven Referenzen nicht stabil – eindeutig gewählt'));
    if (res.ambiguous) warnings.push(tn(res.ambiguous, '1 aktiver Parameter überlappt sich im Speicher mit einem anderen und wurde nicht gelesen', '{n} aktive Parameter überlappen sich im Speicher mit anderen und wurden nicht gelesen', { n: num(res.ambiguous) }));
    if (res.unread) warnings.push(tn(res.unread, '1 aktiver Parameter nicht übernommen – sein Speicherbereich fehlt in der Datei oder ist zu kurz', '{n} aktive Parameter nicht übernommen – ihr Speicherbereich fehlt in der Datei oder ist zu kurz', { n: num(res.unread) }));
    for (const x of res.invalidItems.slice(0, 5)) warnings.push(t('Wert im Gerät ungültig: {name} = {value}', { name: x.name, value: x.value }));
    if (res.invalid > 5) warnings.push(t('{n} weitere ungültige Werte im Gerät', { n: num(res.invalid - 5) }));
    if (res.ignored.length) warnings.push(tn(res.ignored.length, '1 Segment der Datei gehört nicht zu dieser Applikation und wurde ignoriert', '{n} Segmente der Datei gehören nicht zu dieser Applikation und wurden ignoriert', { n: num(res.ignored.length) }));
    rep.hints.push(...warnings);
    if (!res.params && res.candidates) {
      return fail('compute', t('Aus dem Speicherabbild konnte kein Parameter gelesen werden – die Speicherbereiche der Datei fehlen oder sind zu kurz.'));
    }
    const sumText = `${tn(res.params, '1 Parameter', '{n} Parameter', { n: num(res.params) })} · ${tn(res.rounds, '1 Runde', '{n} Runden', { n: num(res.rounds) })}`;
    step('compute', 'ok', notTaken ? t('{read}, {n} nicht übernommen', { read: sumText, n: num(notTaken) }) : sumText);
    if (dlg.cancelled) return stop('compute');

    step('apply', 'running');
    dlg.cancellable(false);
    await tick();
    const done = tn(res.params, '1 Parameter übernommen', '{n} Parameter übernommen', { n: num(res.params) });
    let fromServer = false;
    try {
      if (st.prj && !st.memoryOnly && ctx.config.api.projects?.devices?.reconstruct) {
        if ((await ctx.saveState?.(st)) === false) {
          return fail('apply', t('Die offenen Änderungen des Geräts konnten nicht gespeichert werden – Speicherabbild nicht übernommen.'));
        }
        const call = () => ctx.config.api.projects.devices.reconstruct(st.prj, st.dev, { image: res.image, parts: ['params'], charset: cs.charset, ...(forced && { params: true }) });
        const out = ctx.deviceUndo ? await ctx.deviceUndo.wrap(st.prj, st.dev, { label: { key: N_('Speicherabbild importiert') }, parts: ['values', 'links'], appId: st.appId, jump: { kind: 'params' } }, call) : await call();
        ctx.valuesSaved?.(st);
        if (out?.unlinked?.length) {
          rep.hints.push(...unlinkHints(out.unlinked));
          await ctx.linkGuard?.refresh(st);
        }
        const stored = await fetchState(sourceOf(ctx.config.api, st), st.pid, st.appId);
        if (stored && Object.keys(stored).length) {
          takeStored(st, stored);
          fromServer = true;
        }
      }
    } catch (e) {
      return fail('apply', t('Übernehmen fehlgeschlagen: {error}', { error: e?.message ?? String(e) }));
    }
    const lost = !fromServer && ctx.linkGuard?.has(st) ? ctx.linkGuard.hidden(st, res.values) : [];
    const undoBefore = fromServer || lost.length ? null : ctx.deviceUndo?.snap(st);
    let saved;
    if (lost.length) {
      const report = ctx.linkGuard.describe(st, lost);
      saved = await ctx.linkGuard.commit(st, lost, { label: { key: N_('Speicherabbild importiert') }, jump: { kind: 'params' } }, () => { st.values = res.values; syncModel(st); repaint(st); ctx.renderProps?.(); });
      if (saved) rep.hints.push(...unlinkHints(report));
    } else {
      const opH = !fromServer ? ctx.deviceUndo?.opFor?.(st, { label: { key: N_('Speicherabbild importiert') }, mergeKey: `okxmem:${Date.now()}`, jump: { kind: 'params' } }) : null;
      if (!fromServer) { st.values = res.values; syncModel(st); }
      repaint(st);
      ctx.renderProps?.();
      saved = fromServer ? true : await ctx.saveState?.(st);
      opH?.end();
    }
    if (saved === false) {
      const reason = t('Die Werte konnten nicht gespeichert werden und wurden zurückgenommen.');
      step('apply', 'error', reason);
      rep.error = reason;
      dlg.finish();
      await dlg.result;
      return true;
    }
    if (undoBefore) ctx.deviceUndo.record(st, { label: { key: N_('Speicherabbild importiert') }, before: undoBefore });
    step('apply', 'ok', done);
    rep.summary = notTaken ? `${done} · ${t('Nicht übernommen')}: ${tn(notTaken, '1 Parameter', '{n} Parameter', { n: num(notTaken) })}` : done;
    dlg.finish();
    ctx.setStatus(done);
    await dlg.result;
    return true;
  }

  function writtenSource(st) {
    const get = ctx.config.api.diagnostics?.device?.program?.written;
    if (!get || st?.prj == null || st.dev == null || st.memoryOnly) return null;
    return {
      load: () => get(st.prj, st.dev).catch(() => null),
      version: () => { const h = ctx.programOps?.state?.().history ?? []; return `${h.length}:${h[0]?.key ?? ''}`; },
    };
  }

  function memoryActions(st) {
    const segments = hasMemory(st?.model);
    return {
      onExport: () => exportMemory(st),
      onImport: (file) => importMemoryFile(st, file),
      canImport: !!st?.model && !st.readonly && !st.busy && segments,
      canExport: segments,
      written: writtenSource(st),
    };
  }

  return { memoryActions, exportMemory, importMemoryFile };
}
