import { t, tn, locale } from './i18n.js';
import { N_, NP_ } from '../core/i18n.js';
import { mergeReconstructGroups } from '../core/device-undo-restore.js';
import { createProgressItem, setProgressStep, finishProgressItem, progressState, progressText, progressSettled } from './row-progress.js';
import { READ_ERRORS } from '../core/reconstruct-memory.js';
import { rowHasApp } from '../core/line-scan-catalog.js';
import { projectAppText } from '../core/line-scan.js';
import { etsVersion } from '../core/format.js';
import { projectOp, stepLabel as L, created } from './project-step.js';

export const ACTIONABLE = new Set(['add', 'complete']);
const MEMORY_POLL_MS = 300;
const INVALID_SHOWN = 3;

export const PARAMS_TEXT = { yes: N_('ja'), no: N_('nein'), unset: N_('nicht angegeben'), unknown: N_('unbekannt') };
export const PARAMS_TITLE = {
  yes: N_('Applikation für Rekonstruktion vorgesehen (Angabe des Herstellers).'),
  no: N_('Applikation laut Hersteller nicht rekonstruierbar – die Parameter sind darum standardmäßig nicht zur Übernahme angekreuzt.'),
  unset: N_('Der Hersteller macht keine Angabe zur Rekonstruktion.'),
  unknown: N_('Dem Katalog ist keine Angabe des Herstellers bekannt – die Parameter sind darum standardmäßig zur Übernahme angekreuzt.'),
};
export const APPLY_TITLE = {
  on: N_('Die Parameter werden aus dem Gerät übernommen.'),
  off: N_('Die Parameter werden nicht übernommen – nur Gerät, Gruppenadressen und Verknüpfungen; vom Bus werden nur die Tabellen gelesen.'),
  forced: N_('Die Parameter werden trotzdem aus dem Gerät übernommen – vom Hersteller nicht vorgesehen.'),
};
export const applyDefault = (mode) => mode !== 'no';
export const paramMode = (r) => (r?.status === 'missing' ? null : r?.match?.reconstructable ?? null);

export const applyKnown = (r) => r?.status !== 'missing' && rowHasApp(r);
export const shownMode = (r) => paramMode(r) ?? (applyKnown(r) ? 'unknown' : null);

const CATALOG_TEXT = { project: N_('im Projektkatalog'), global: N_('im globalen Katalog'), none: N_('nicht vorhanden'), mask: N_('Vorschlag über die Maske'), manufacturer: N_('Vorschlag über den Hersteller') };
export function applicationCell(r) {
  if (!r.application) return r.appFromProject ? t('{app} (laut Projekt)', { app: r.match?.name || projectAppText(r.projectApp) }) : r.state === 'read' && r.match ? t('nicht gemeldet') : null;
  if (r.application.empty) return t('keine Applikation geladen');
  return r.match?.name ? `${r.match.name} v${etsVersion(r.application.version)}` : r.appText;
}
export function catalogCell(r) {
  if (!r.match || r.application?.empty) return null;
  if (r.match.status === 'other') return t('andere Version: {versions}', { versions: r.match.versions.join(', ') });
  return t(CATALOG_TEXT[r.match.status]);
}

export const ADOPT_BLOCK = {
  notForeign: N_('Nur Geräte „nicht im Projekt“ können ins Projekt übernommen werden.'),
  noApplication: N_('Von diesem Gerät ist keine Applikation bekannt (nicht gelesen oder keine geladen).'),
  noProducts: N_('Im Projektkatalog und im globalen Katalog gibt es keine passenden Produktdaten.'),
  appDiffers: N_('Im Projekt steht unter dieser Adresse ein Gerät mit anderer Applikation – es wird nicht überschrieben.'),
  tunnel: N_('Diese Adresse gehört im Projekt zu einem Tunnel – es wird kein Gerät angelegt oder ergänzt.'),
  conflict: N_('Unter dieser Adresse antworten mehrere Geräte (Adresskonflikt) – erst den Konflikt beheben, dann rekonstruieren.'),
  noAppReported: N_('Das Gerät meldet keine Applikation, und im Katalog gibt es kein Produkt dieses Herstellers – bitte erst die Produktdaten importieren.'),
};
export const blockText = (row, reason) => t(reason === 'noApplication' && !row?.application && row?.state !== 'missing' ? ADOPT_BLOCK.noAppReported : ADOPT_BLOCK[reason] ?? ADOPT_BLOCK.noProducts);
export const SKIP_TEXT = {
  notFound: N_('Übersprungen – Gerät nicht gefunden'), noProject: N_('Übersprungen – kein Projekt gewählt'),
  conflict: N_('Übersprungen – Adresskonflikt'), tunnel: N_('Übersprungen – Adresse eines Tunnels'),
  noApplication: N_('Übersprungen – keine Applikation bekannt'), noProducts: N_('Übersprungen – keine passenden Produktdaten'),
  appDiffers: N_('Übersprungen – im Projekt eine andere Applikation'),
};
const NOTE_TEXT_ONE = {
  gaSkipped: N_('1 Gruppenadresse ohne passenden Gruppenbereich nicht angelegt'),
  koUnknown: N_('1 Verknüpfung mit unbekannter Objektnummer'),
  linkRejected: N_('1 Verknüpfung gegen die Regeln (Größe/Datentyp) nicht angelegt'),
  linkSizeMismatch: N_('1 Verknüpfung mit abweichender Objektgröße wie im Gerät übernommen'),
};
const NOTE_TEXT = {
  unstable: N_('Zuordnung der Werte zu den aktiven Referenzen nicht stabil – eindeutig gewählt'),
  noParams: N_('keine Parameter lesbar'), noTables: N_('Gruppenadressen und Verknüpfungen nicht lesbar'), tableInvalid: N_('Tabellen im Gerät leer oder ungültig'),
  gaSkipped: N_('{n} Gruppenadressen ohne passenden Gruppenbereich nicht angelegt'), koUnknown: N_('{n} Verknüpfungen mit unbekannter Objektnummer'),
  linkRejected: N_('{n} Verknüpfungen gegen die Regeln (Größe/Datentyp) nicht angelegt'),
  linkSizeMismatch: N_('{n} Verknüpfungen mit abweichender Objektgröße wie im Gerät übernommen'),
  assocUnprogrammed: N_('Verknüpfungstabelle im Gerät nicht programmiert (Grundabbild) – keine Verknüpfungen übernommen'),
  paramsSkipped: N_('Parameter nicht übernommen (Applikation laut Hersteller nicht rekonstruierbar)'),
  paramsDeselected: N_('Parameter nicht übernommen (abgewählt)'),
  invalidValue: N_('Wert im Gerät ungültig: {name} = {value}'),
  paramsForced: N_('Parameter trotz fehlender Rekonstruierbarkeit übernommen – vom Hersteller nicht vorgesehen'),
  serialFailed: N_('Seriennummer nicht übernommen: {reason}'),
};
const WARN_NOTES = new Set(['paramsForced', 'invalidValue', 'serialFailed']);

export const productLabel = (p) => `${p.name}${p.orderNumber ? ` (${p.orderNumber})` : ''}`;
export const serialOf = (r) => { const s = String(r.serial ?? '').replace(':', '').toUpperCase(); return /^[0-9A-F]{12}$/.test(s) ? s : ''; };
export const isApp = (a) => !!a && Number.isInteger(a.manufacturer) && !a.empty;
export const bytesText = (n) => Number(n).toLocaleString(locale());

const PRESET_STEPS = { connect: { id: 'connect', label: NP_('Rekonstruktion', 'Verbinden') }, detect: { id: 'detect', label: N_('Applikation prüfen') } };
export function withPresets(plan, { connect = '', detect = '' } = {}) {
  if (!ACTIONABLE.has(plan.kind)) return plan;
  return { ...plan, steps: [...(connect ? [{ ...PRESET_STEPS.connect, preset: true, text: connect }] : []), ...(detect ? [{ ...PRESET_STEPS.detect, preset: true, text: detect }] : []), ...plan.steps] };
}

export function createRun(plans, { choice }) {
  const run = { active: true, cancelled: false, items: new Map(), used: new Map(), apdu: new Map(), deviceApp: new Map() };
  for (const { r, plan } of plans) {
    const item = createProgressItem(plan.steps);
    for (const s of plan.steps) if (s.preset) setProgressStep(item, s.id, { state: 'ok', text: s.text });
    if (!ACTIONABLE.has(plan.kind)) finishProgressItem(item, { state: 'skipped', text: t(SKIP_TEXT[plan.reason] ?? SKIP_TEXT.noProducts) });
    run.items.set(r.ia, item);
    if (plan.product && !plan.projectProduct && ACTIONABLE.has(plan.kind) && (plan.kind !== 'complete' || !plan.ambiguous || choice.has(r.ia))) run.used.set(r.ia, plan.product);
  }
  return run;
}

export const readReason = (err, errorText) => (READ_ERRORS[err?.code] ? t(READ_ERRORS[err.code], err.params ?? {}) : errorText(err?.code ?? 'connect', err?.detail ?? '', err?.params ?? null));
export const failText = (got) => (got.code === 'appMismatch' ? got.reason : t('Speicher nicht lesbar: {grund}', { grund: got.reason }));

export async function readMemory(env, device, item, run, ia, choice = {}) {
  const api = env.api.diagnostics?.device?.memory;
  if (!api) return { reason: t('Das Auslesen des Speichers steht hier nicht zur Verfügung.') };
  let job;
  if (run.items?.size > 1) run.op ??= `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const opts = { ...('params' in choice && choice), ...(env.from && { from: env.from }), ...(run.op && { op: run.op }) };
  try { job = await (Object.keys(opts).length ? api.start(env.project, device.id, opts) : api.start(env.project, device.id)); } catch (e) { return { reason: e?.message ?? String(e) }; }
  let asked = false;
  while (job.state === 'running') {
    const s = job.steps?.read;
    if (s?.info?.apdu && JSON.stringify(run.apdu.get(ia)) !== JSON.stringify(s.info.apdu)) { run.apdu.set(ia, s.info.apdu); env.renderProps?.(); }
    setProgressStep(item, 'memory', { state: 'running', progress: s?.total ? Math.min(1, (s.done ?? 0) / s.total) : 0, text: job.waitPress === true ? t('Programmiertaste am Gerät drücken') : s?.total ? t('{done} von {total} Byte', { done: bytesText(s.done ?? 0), total: bytesText(s.total) }) : '' });
    env.redraw();
    await new Promise((resolve) => { setTimeout(resolve, MEMORY_POLL_MS); });
    try {
      if (run.cancelled && !asked) { asked = true; job = await api.cancel(job.id); } else job = await api.get(job.id);
    } catch (e) { return { reason: e?.message ?? String(e) }; }
  }
  if (job.state === 'cancelled') return { cancelled: true };
  if (job.image?.apdu || job.steps?.read?.info?.apdu) run.apdu.set(ia, job.image?.apdu ?? job.steps.read.info.apdu);
  if (job.image && 'deviceApp' in job.image) run.deviceApp.set(ia, job.image.deviceApp);
  if (job.state === 'done' && job.image) return { image: job.image };
  return { reason: readReason(job.error, env.errorText), code: job.error?.code };
}

const UNLINK_SHOWN = 10;
export function unlinkHints(kos = []) {
  const out = kos.slice(0, UNLINK_SHOWN).map(({ ko, gas }) => tn(gas.length,
    'KO {ko} ist nicht mehr sichtbar, Verknüpfung entfernt: {ga}', 'KO {ko} ist nicht mehr sichtbar, Verknüpfungen entfernt: {ga}', { ko, ga: gas.join(', ') }));
  if (kos.length > UNLINK_SHOWN) out.push(tn(kos.length - UNLINK_SHOWN, 'Bei 1 weiteren ausgeblendeten KO wurden Verknüpfungen entfernt', 'Bei {n} weiteren ausgeblendeten KOs wurden Verknüpfungen entfernt'));
  return out;
}

export function readHints(got, errorText) {
  const hints = [];
  if (got.image?.deviceApp === null) hints.push(t('Applikation im Gerät nicht prüfbar'));
  for (const e of (got.image?.errors ?? []).filter((x) => !(got.only === 'params' && x.part === 'tables') && !(got.only === 'groups' && x.part === 'params'))) hints.push(e.part === 'tables' ? t('Tabellen nicht lesbar: {grund}', { grund: readReason(e, errorText) }) : t('Parameter nicht lesbar: {grund}', { grund: readReason(e, errorText) }));
  const unreadable = new Set((got.image?.errors ?? []).map((e) => e.part));
  let invalidShown = 0;
  for (const n of got.notes) {
    if ((n.code === 'noParams' && unreadable.has('params')) || (n.code === 'noTables' && (unreadable.has('tables') || got.image?.tablesSkipped))) continue;
    if (n.code === 'koUnlinked') { hints.push(...unlinkHints(n.kos)); continue; }
    if (n.code === 'invalidValue') { if (++invalidShown > INVALID_SHOWN) continue; }
    hints.push(t((n.n === 1 && NOTE_TEXT_ONE[n.code]) || NOTE_TEXT[n.code] || n.code, { n: n.n ?? 0, name: n.name ?? '', value: n.value ?? '', reason: n.reason ?? '' }));
  }
  const invalidMore = got.notes.filter((n) => n.code === 'invalidValue').length - INVALID_SHOWN;
  if (invalidMore > 0) hints.push(tn(invalidMore, '1 weiterer ungültiger Wert im Gerät', '{n} weitere ungültige Werte im Gerät'));
  return hints;
}

const MAIN_GROUPS = {
  nn: N_('{m} Gruppenadressen, {k} Verknüpfungen übernommen'), n1: N_('{m} Gruppenadressen, 1 Verknüpfung übernommen'),
  '1n': N_('1 Gruppenadresse, {k} Verknüpfungen übernommen'), 11: N_('1 Gruppenadresse, 1 Verknüpfung übernommen'),
};
const MAIN_ALL = {
  nnn: N_('{n} Parameter, {m} Gruppenadressen, {k} Verknüpfungen übernommen'), nn1: N_('{n} Parameter, {m} Gruppenadressen, 1 Verknüpfung übernommen'),
  n1n: N_('{n} Parameter, 1 Gruppenadresse, {k} Verknüpfungen übernommen'), n11: N_('{n} Parameter, 1 Gruppenadresse, 1 Verknüpfung übernommen'),
  '1nn': N_('1 Parameter, {m} Gruppenadressen, {k} Verknüpfungen übernommen'), '1n1': N_('1 Parameter, {m} Gruppenadressen, 1 Verknüpfung übernommen'),
  '11n': N_('1 Parameter, 1 Gruppenadresse, {k} Verknüpfungen übernommen'), 111: N_('1 Parameter, 1 Gruppenadresse, 1 Verknüpfung übernommen'),
};
const one = (...ns) => ns.map((x) => (x === 1 ? '1' : 'n')).join('');
export const readMain = (got) => (got.only === 'groups' ? t(MAIN_GROUPS[one(got.groups, got.links)], { m: got.groups, k: got.links })
  : got.only === 'params' || got.image?.tablesSkipped ? tn(got.params, '1 Parameter übernommen', '{n} Parameter übernommen')
    : t(MAIN_ALL[one(got.params, got.groups, got.links)], { n: got.params, m: got.groups, k: got.links }));

export function readSummary(got, errorText) {
  const hints = readHints(got, errorText);
  const main = readMain(got);
  return hints.length ? `${main} – ${hints.join('; ')}` : main;
}

export function deviceReport(run, ia, { errorText, project = '', device = null } = {}) {
  const out = { summary: '', error: '', note: '', hints: [], open: null };
  const item = run?.items.get(ia);
  if (!item || !progressSettled(item)) return out;
  const state = progressState(item);
  const res = run.results?.get(ia);
  const got = res?.got;
  if (state === 'error') out.error = progressText(item);
  else if (state === 'skipped') out.note = progressText(item);
  else if (state === 'cancelled') out.note = t('Abgebrochen');
  else if (got?.image) { out.summary = readMain(got); out.hints = readHints(got, errorText); } else if (got) out.error = failText(got);
  if (got?.image && state === 'error') out.hints = readHints(got, errorText);
  const dev = res?.device ?? device;
  if (dev && project) out.open = { label: t('Im Projekt öffnen'), href: `#/prj/${project}/dev/${dev.id}` };
  return out;
}

export const undoEnv = (ctx) => ({
  canWrap: (prj) => !!ctx.deviceUndo && !!ctx.undoProjectOpen?.(prj),
  wrap: (prj, dev, info, fn) => ctx.deviceUndo.wrap(prj, dev, info, fn),
  forget: (prj, dev) => ctx.deviceUndo?.forgetDevice(`prj:${prj}/dev:${dev}`),
});
export const stateEnv = (ctx) => ({
  commitOpen: async (prj, dev) => { const st = ctx.deviceStateOf?.(prj, dev); if (st) await ctx.commitPending?.(st); },
  settleSaves: async (prj, dev) => { const st = ctx.deviceStateOf?.(prj, dev); if (st) await ctx.commitPending?.(st); return st && ctx.saveState ? (await ctx.saveState(st)) !== false : true; },
  adoptValues: (prj, dev) => ctx.adoptServerValues?.(prj, dev),
  bound: (ctx.boundRuns ??= new Set()),
});
const NO_HOOKS = { gas() {}, created() {}, dptBefore() {}, cancel() {}, outside: (f) => f(), recorded: false };
const UNDO_RECON = N_('Rekonstruktion (Parameter: {n}, Gruppenadressen: {m}, Verknüpfungen: {k})');
const UNDO_RECON_PLAIN = N_('Rekonstruktion');
const UNDO_RECON_NEW = N_('Gerät „{name}“ aus dem Gerät rekonstruiert');

export async function reconstructDevices(env, plans, run) {
  env.bound?.add(run);
  try {
    const prj = env.project;
    const papi = env.api.projects;
    const { choice } = env;
    run.results = new Map();
    let first = true;
    let devices = null;
    const projectDevice = async (r) => {
      devices ??= (await papi.get(prj)).devices ?? [];
      const d = devices.find((x) => x.address === r.address);
      if (!d) throw new Error(t('Das Projektgerät wurde nicht gefunden.'));
      return d;
    };
    for (const { r, plan } of plans) {
      if (!ACTIONABLE.has(plan.kind)) continue;
      const item = run.items.get(r.ia);
      let pid = plan.req?.device.pid ?? plan.product?.pid;
      const got = { image: null, reason: '', params: 0, groups: 0, links: 0, notes: [], ...(plan.only && { only: plan.only }) };
      run.results.set(r.ia, { got, device: null });
      const groupsLog = [];
      let existing = null;
      if (env.undo?.canWrap(prj) && !plan.steps.some((s) => s.id === 'device')) { try { existing = await projectDevice(r); } catch { existing = null; } }
      if (!existing && env.settleSaves && plan.steps.some((s) => s.id === 'params' && !s.preset) && !plan.steps.some((s) => s.id === 'device')) {
        try { const d = await projectDevice(r); await env.settleSaves(prj, d.id); } catch { }
      }
      let paramsWritten = null;
      const runSteps = async (h) => {
      for (const step of plan.steps) {
        if (step.preset) continue;
        if (run.cancelled) { setProgressStep(item, step.id, { state: 'cancelled' }); continue; }
        setProgressStep(item, step.id, { state: 'running' });
        env.redraw();
        try {
          let text = '';
          let state = 'ok';
          if (step.id === 'catalog') {
            const res = await papi.catalog.add(prj, { pid: plan.req.global, appId: plan.req.device.appId, item: plan.req.device.item });
            pid = res?.entry?.id ?? pid;
            first = false;
            text = t('Produktdaten übernommen');
          } else if (step.id === 'device') {
            try {
              await papi.devices.add(prj, { ...plan.req.device, pid, ...(first && { adopt: true }) });
              text = t('Gerät angelegt');
            } catch (e) {
              if (!plan.req.device.serialNumber) throw e;
              const { serialNumber: _skip, ...withoutSerial } = plan.req.device;
              await papi.devices.add(prj, { ...withoutSerial, pid, ...(first && { adopt: true }) });
              const reason = e?.message ?? String(e);
              got.notes.push({ code: 'serialFailed', reason });
              state = 'skipped'; text = t('Gerät angelegt – Seriennummer nicht übernommen: {reason}', { reason });
            }
            first = false;
            devices = null;
          } else if (step.id === 'complete') {
            const d = await projectDevice(r);
            const patch = {};
            const serial = serialOf(r) && serialOf(r) !== String(d.serialNumber ?? '').toUpperCase() ? serialOf(r) : '';
            if (!d.product && plan.product?.pid === d.pid && (!plan.ambiguous || choice.has(r.ia))) {
              if (plan.product.item) patch.item = plan.product.item;
              else if (plan.product.productRef) patch.productRef = plan.product.productRef;
            }
            if (serial) {
              try { await papi.devices.update(prj, d.id, { ...patch, serialNumber: serial }); text = t('Angaben ergänzt'); } catch (e) {
                const reason = e?.message ?? String(e);
                got.notes.push({ code: 'serialFailed', reason });
                state = 'skipped'; text = t('Seriennummer nicht übernommen: {reason}', { reason });
                if (Object.keys(patch).length) { try { await papi.devices.update(prj, d.id, patch); } catch (e2) { text = `${text}; ${e2?.message ?? String(e2)}`; } }
              }
            } else if (Object.keys(patch).length) { await papi.devices.update(prj, d.id, patch); text = t('Angaben ergänzt'); } else text = t('Nichts zu ergänzen');
          } else if (step.id === 'memory') {
            const device = await projectDevice(r);
            const out = await h.outside(() => readMemory(env, device, item, run, r.ia, env.applyChoice(r)));
            if (out.cancelled) { setProgressStep(item, step.id, { state: 'cancelled' }); continue; }
            if (out.image) { got.image = out.image; text = tn(out.image.bytes ?? 0, '1 Byte gelesen', '{n} Byte gelesen', { n: bytesText(out.image.bytes ?? 0) }); } else { got.reason = out.reason; got.code = out.code; state = 'skipped'; text = failText(got); }
          } else if (step.id === 'params' || step.id === 'groups') {
            if (!got.image) { state = 'skipped'; text = t('Übersprungen'); } else if (step.id === 'groups' && got.image.tablesSkipped) {
              state = 'skipped';
              text = t('Übersprungen');
            } else {
              const res = await papi.devices.reconstruct(prj, (await projectDevice(r)).id, { image: got.image, parts: [step.id], ...env.applyChoice(r) });
              got.notes.push(...(res.notes ?? []));
              if (res.groups) groupsLog.push(res.groups);
              if (step.id === 'params') {
                paramsWritten = (await projectDevice(r)).id;
                got.params = res.params ?? 0;
                const skip = (res.notes ?? []).find((n) => n.code === 'paramsSkipped' || n.code === 'paramsDeselected');
                if (skip) { state = 'skipped'; text = skip.code === 'paramsSkipped' ? t('Nicht übernommen – laut Hersteller nicht rekonstruierbar') : t('Nicht übernommen – abgewählt'); } else text = tn(got.params, '1 Parameter', '{n} Parameter');
              } else {
                got.groups = (res.groups?.found ?? 0) - (res.groups?.skipped ?? 0);
                got.links = (res.links?.added ?? 0) + (res.links?.existing ?? 0);
                text = t('{m} Gruppenadressen, {k} Verknüpfungen', { m: got.groups, k: got.links });
              }
            }
          }
          setProgressStep(item, step.id, { state, text });
        } catch (e) {
          setProgressStep(item, step.id, { state: 'error', text: e?.message ?? String(e) });
          break;
        }
      }
      const merged = mergeReconstructGroups(groupsLog);
      h.gas(merged.touchedIds);
      h.created(merged.createdIds);
      h.dptBefore(merged.dptBefore);
      };
      try {
      if (existing) {
        const info = {
          parts: ['links', 'coms', 'fields', 'gaDpts', 'nodes', 'values'], jump: { kind: 'params' }, appId: existing.appId,
          label: () => (got.params || got.groups || got.links ? { key: UNDO_RECON, params: { n: got.params, m: got.groups, k: got.links } } : { key: UNDO_RECON_PLAIN }),
        };
        await env.commitOpen?.(prj, existing.id);
        await env.undo.wrap(prj, existing.id, info, (h) => runSteps(h));
      } else {
        await projectOp(env.api, { label: L(UNDO_RECON_NEW, { name: plan.req?.device?.name || plan.product?.name || r.address || String(r.ia ?? '') }), jump: created('dev', { view: 'topology', parent: { kind: 'none' } }) },
          (op) => runSteps({ ...NO_HOOKS, outside: (f) => (op?.pause ? op.pause(f) : f()) }));
      }
      } catch (e) {
        const text = e?.message ?? String(e);
        for (const st of item.steps) if (!st.preset && !['ok', 'skipped', 'cancelled', 'error'].includes(st.state)) setProgressStep(item, st.id, { state: 'error', text });
        if (progressState(item) !== 'error') finishProgressItem(item, { state: 'error', text });
      }
      if (paramsWritten && env.adoptValues) { try { await env.adoptValues(prj, paramsWritten); } catch { } }
      if (progressState(item) === 'ok' && plan.steps.some((s) => s.id === 'memory')) {
        finishProgressItem(item, { state: 'ok', text: got.image ? readSummary(got, env.errorText) : failText(got), warn: got.notes.some((n) => WARN_NOTES.has(n.code)) || got.image?.deviceApp === null || !got.image });
      }
      if (progressState(item) === 'ok') env.onOk?.(r.ia);
      if (env.wantDevice) { try { run.results.get(r.ia).device = await projectDevice(r); } catch { } }
      env.redraw();
    }
  } finally { env.bound?.delete(run); }
}
