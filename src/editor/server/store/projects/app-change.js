
import crypto from 'node:crypto';
import { effectiveCharset, isCharset, projectCharset } from '../../../../shared/core/charset.js';
import { removeChannelRefs, walkFunctions } from '../../../../shared/core/functions.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { replacesInZip } from '../../../../shared/core/meta.js';
import { changeWays, compatibility, countLinks, droppedLinks, fullValues, linkedBlock, planApplicationChange, relinkComs, unlinkComs } from '../../../../shared/core/upgrade.js';
import { changePaths } from '../../../../shared/core/upgrade-paths.js';
import { nextAt, now, runSteps, runStepsPaced, StoreError } from './base.js';
import { instanceModelFor, onDropMemory } from './derive.js';
import { resetLoaded } from './checks.js';
import { late } from './ctx.js';
import { zipView } from './product-store.js';
import { createServerCalc, calcOptionsFor } from '../../calc-vm.js';

export const TICKET_MS = 15 * 60 * 1000;
export const TICKET_MAX = 16;
export const CALC_ROUNDS = 8;

const staleError = () => new StoreError(409, N_('Das Ergebnis der Vorabprüfung gilt nicht mehr – Gerät oder Projekt wurden inzwischen geändert. Bitte erneut prüfen.'), { code: 'changeStale' });
const cancelledError = () => new StoreError(409, N_('Abgebrochen – die Applikation wurde nicht geprüft.'), { code: 'cancelled' });
const abortedError = () => new StoreError(409, N_('Abgebrochen – die Anfrage endete vor dem Schreiben, die Applikation wurde nicht gewechselt. Bitte erneut prüfen.'), { code: 'changeAborted' });
const impossibleError = () => new StoreError(400, N_('Für diese Version gibt es keinen vorgesehenen Migrationsweg – nur die Standardeinstellung ist möglich.'), { code: 'migrateImpossible' });

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const hashOf = (v) => crypto.createHash('sha256').update(JSON.stringify(sorted(v) ?? null)).digest('base64url');

export function createAppChange(ctx) {
  const { catalog, linkedComs, replacesCache, appChanging, appChangeRun } = ctx;
  const tickets = ctx.appTickets ?? new Map();
  const clock = () => (typeof ctx.editNow === 'function' ? ctx.editNow() : Date.now());
  const ticketsRef = new WeakRef(tickets);
  onDropMemory((prj) => { const m = ticketsRef.deref(); if (m) for (const [id, x] of m) if (x.prj === prj) m.delete(id); });
  let serverCalc = null;
  const calcOf = () => (serverCalc ??= createServerCalc(calcOptionsFor(ctx.calcSpawn)));
  const { appChangeBusy, guardedSteps, saveProjectSteps, tick } = late(ctx, 'appChangeBusy', 'guardedSteps', 'saveProjectSteps', 'tick');
  const { appsStamp, xmlStageValues, writeView, autoGroupKeys, gasOfDevice, fastAckSlots, checkAppId, checkPid, checkProductCapabilities, checkProductSchema, chooseFassung, currentComs, entrySchema, findDevice, localizedTemplate, productZip, publicIndex, readProject, readState, tunnelsForApp, warmTunnelSlots, withoutImage, productView } = late(ctx, 'appsStamp', 'xmlStageValues', 'writeView', 'autoGroupKeys', 'gasOfDevice', 'fastAckSlots', 'checkAppId', 'checkPid', 'checkProductCapabilities', 'checkProductSchema', 'chooseFassung', 'currentComs', 'entrySchema', 'findDevice', 'localizedTemplate', 'productZip', 'publicIndex', 'readProject', 'readState', 'tunnelsForApp', 'warmTunnelSlots', 'withoutImage', 'productView');

  const loadTemplate = (prj, pid, appId, lang, { global = false } = {}) => (global ? catalog?.getTemplate(pid, appId, lang) ?? null : localizedTemplate(prj, pid, appId, lang));

  function loadDeviceModel(prj, d, { st, lang, values } = {}) {
    if (!d?.appId || !d.pid) return null;
    st ??= values ? null : readState(prj, d, () => localizedTemplate(prj, d.pid, d.appId));
    const tpl = localizedTemplate(prj, d.pid, d.appId, lang ?? st?.lang);
    return tpl ? instanceModelFor(tpl, values ?? st?.values ?? {}) : null;
  }

  function planChange(prj, dev, { pid, appId, global = false, charset, migrate = true } = {}, t = undefined, lang = undefined) {
    return planWith(changeSetup(prj, dev, { pid, appId, global, charset }, lang), { migrate, t, unlinkAll: migrate === false });
  }

  function changeSetup(prj, dev, { pid, appId, global = false, charset } = {}, lang = undefined) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    checkPid(pid);
    checkAppId(appId);
    let entry = global ? catalog?.getEntry(pid) : publicIndex(prj).find((e) => e.id === pid);
    if (!entry) throw new StoreError(404, global ? N_('Produkt nicht im globalen Katalog.') : N_('Produkt nicht im Projektkatalog.'));
    if (!(entry.apps ?? []).some((a) => a.id === appId)) throw new StoreError(404, 'Applikation nicht im Produkt.');
    if (global) {
      const c = chooseFassung(prj, p, entry, appId);
      if (c.entry !== entry) { entry = c.entry; pid = entry.id; appId = c.appId; }
    }
    if (d.appId === appId) throw new StoreError(400, 'Das Gerät verwendet diese Applikation bereits.');
    checkProductSchema(p, entrySchema(entry, { global }));
    checkProductCapabilities(p, productZip(prj, entry, global), appId);

    const old = d.appId ? readState(prj, d) ?? {} : {};
    const newTemplate = loadTemplate(prj, pid, appId, lang || old?.lang, { global });
    if (!newTemplate) throw new StoreError(404, 'Applikation nicht im Produkt.');
    const oldTemplate = d.appId ? loadTemplate(prj, d.pid, d.appId, lang || old?.lang) : null;
    const setting = isCharset(charset) ? charset : undefined;
    const cs = effectiveCharset(newTemplate, { project: p, setting }).charset;
    const maker = publicIndex(prj).find((e) => e.id === d.pid)?.manufacturerId ?? entry.manufacturerId;
    const known = oldTemplate ? knownVersions(prj, maker, oldTemplate.number) : [];
    const compat = compatibility(oldTemplate ?? { id: d.appId }, newTemplate, known);
    return { prj, p, d, pid, appId, old, oldTemplate, newTemplate, cs, maker, known, compat, lang: lang || old?.lang || '', setting };
  }

  function planWith(s, { migrate = true, t, calc = null, progress = null, unlinkAll = false } = {}) {
    const { prj, p, d, old } = s;
    const plan = planApplicationChange({
      oldTemplate: s.oldTemplate, newTemplate: s.newTemplate, inst: instanceModelFor, oldAppId: d.appId, saved: old ?? {}, linked: linkedComs(p, d), links: d.links ?? null, charset: s.cs, ...(t ? { t } : {}),
      migrate: migrate !== false, unlinkAll, now: nextAt(old?.savedAt, old?.changedAt), known: s.known,
      comSettings: (oldFull, oldModel) => currentComs(prj, d, { model: oldModel, values: oldFull }), calc, progress,
    });
    return { p, d, ...plan };
  }

  function knownVersions(prj, manufacturerId, number) {
    const out = [];
    const add = (e, key, stampOf, view) => {
      if (!manufacturerId || e.manufacturerId !== manufacturerId) return;
      for (const a of e.apps ?? []) {
        if (String(a.number) !== String(number)) continue;
        let replaces = a.replaces;
        if (!Array.isArray(replaces)) {
          const stamp = stampOf();
          if (!replacesCache.has(key, stamp)) {
            let m = {};
            try { const zip = view(); if (zip) m = replacesInZip(zip); } catch { }
            replacesCache.set(key, stamp, m);
          }
          replaces = replacesCache.get(key, stamp)[a.id] ?? [];
        }
        out.push({ id: a.id, number: a.number, version: a.version, replaces });
      }
    };
    for (const e of publicIndex(prj)) add(e, `${prj}/${e.id}`, () => appsStamp(prj, e.id), () => productView(prj, e.id));
    for (const e of catalog?.listProducts?.() ?? []) add(e, `|${e.id}`, () => 'global', () => { const b = catalog.getFile(e.id); return b ? zipView(b) : null; });
    return out;
  }

  const changeApplication = (prj, dev, body, opts) => runSteps(changeApplicationSteps(prj, dev, body, opts));
  function* changeApplicationSteps(prj, dev, { pid, appId, charset, migrate, unlinkDropped } = {}, { t, lang, planned = null } = {}) {
    yield 'app';
    const { p, d, next, mapped, dropped, warnings, coms, comSettings, nextComs, compat, migrate: mig, unlink, relink, unlinkAll } = planned ?? planChange(prj, dev, { pid, appId, charset, migrate: migrate !== false }, t, lang);
    const block = linkedBlock(coms, d.appId);
    if (block && unlinkDropped !== true) throw new StoreError(409, block.text, {}, block.params);
    const unlinked = block || unlinkAll ? unlink : [];

    const channelRefs = [];
    if (appId !== d.appId) walkFunctions(p.buildings, (f) => { for (const c of f.channels ?? []) if (c.device === dev) channelRefs.push({ func: f.id, ...c }); });
    const gasBefore = gasOfDevice(d);
    const prevAppId = d.appId;
    const gone = new Set(unlinked.map((x) => x.com));
    const freed = [...new Set(unlinked.flatMap((x) => d.links?.[x.com] ?? []))].filter((ga) => !Object.entries(d.links ?? {}).some(([k, l]) => !gone.has(k) && Array.isArray(l) && l.includes(ga)));
    if (freed.length) fastAckSlots(prj, p, null, freed.map((ga) => ({ device: d.id, ga })), { receives: () => false });
    Object.assign(d, { pid, appId, modified: now() });
    if (appId !== prevAppId) tunnelsForApp(prj, p, d);
    if (d.loaded && typeof d.loaded === 'object') { d.loaded = { ...d.loaded }; resetLoaded(d, 'application', 'parameters', 'groups'); }
    d.image = { checkSums: null, loadedImage: null };
    if (Object.keys(nextComs).length || d.ets?.id) d.coms = nextComs;
    else delete d.coms;
    if (unlinked.length) unlinkComs(d, unlinked.map((x) => x.com));
    relinkComs(d, relink);
    if (channelRefs.length) removeChannelRefs(p.buildings, dev);
    autoGroupKeys(prj, p, new Set([...gasBefore, ...gasOfDevice(d)]));
    yield 'write';
    yield* commitDeviceStateSteps(prj, dev, p, next);
    ctx.refreshFacts?.(prj, [dev]);
    const device = readProject(prj).devices.find((x) => x.id === d.id) ?? d;
    return { device: withoutImage(device), mapped: mapped.length, dropped, warnings, coms, comSettings, unlinked, compat, migrate: mig };
  }

  function stampOf({ prj, p, d, old, to, setting, known }) {
    return hashOf({
      from: [d.pid ?? null, d.appId ?? null], to: [to.pid, to.appId], content: [d.pid, to.pid].map((pid) => (pid ? appsStamp(prj, pid) : null)), values: old?.values ?? {}, links: d.links ?? {}, linked: [...(linkedComs(p, d) ?? [])].map(String).sort(),
      coms: d.coms ?? null, charset: projectCharset(p, setting), known: [...new Set((known ?? []).map((k) => `${k.id}|${k.version}|${(k.replaces ?? []).join(',')}`))].sort(),
    });
  }

  function putTicket(entry) {
    const at = clock();
    for (const [id, x] of tickets) if (x.expires <= at) tickets.delete(id);
    while (tickets.size >= TICKET_MAX) tickets.delete(tickets.keys().next().value);
    let id;
    do id = crypto.randomBytes(18).toString('base64url'); while (tickets.has(id));
    const expires = at + TICKET_MS;
    tickets.set(id, { ...entry, expires });
    return { ticket: id, expiresAt: new Date(expires).toISOString() };
  }

  const withLinks = (coms, d, oldModel) => coms.map((c) => ({ ...c, links: droppedLinks([{ ...c, linked: true }], d.links ?? null, { oldAppId: d.appId, oldModel })[0]?.gas.length ?? 0 }));
  const planOnly = ({ next, mapped, dropped, warnings, coms, comSettings, nextComs, compat, migrate, unlink, unlinkAll, relink }) => ({ next, mapped, dropped, warnings, coms, comSettings, nextComs, compat, migrate, unlink, unlinkAll, relink });

  async function checkApplication(prj, dev, body = {}, { t, lang, calcLang, progress = () => {}, signal } = {}) {
    const step = async () => { await new Promise((resolve) => setImmediate(resolve)); if (signal?.aborted) throw cancelledError(); };
    if (signal?.aborted) throw cancelledError();
    progress({ step: 'compat' });
    const s = changeSetup(prj, dev, { pid: body.pid, appId: body.appId, global: body.global === true, charset: body.charset }, lang);
    const ways = changeWays(s.compat);
    if (!body.global) warmTunnelSlots(prj, s.pid, s.appId);
    progress({ step: 'compat', done: 1, total: 1, info: { compat: s.compat } });
    await step();

    let migrate = null;
    if (ways.migrate !== 'impossible') {
      const planProgress = (round = 0) => ({ done, total }) => {
        if (signal?.aborted) throw cancelledError();
        progress(round ? { step: 'calc', done: Math.min(round, CALC_ROUNDS), total: CALC_ROUNDS } : { step: 'plan', done, total });
      };
      let asked = false;
      let plan = planWith(s, { migrate: true, t, calc: () => { asked = true; return undefined; }, progress: planProgress() });
      await step();
      if (asked) {
        let session = null;
        try {
          session = calcOf().session({ lang: calcLang, script: plan.newModel?.script ?? '', change: true });
          for (let round = 1; ; round++) {
            progress({ step: 'calc', done: Math.min(round, CALC_ROUNDS), total: CALC_ROUNDS });
            plan = planWith(s, { migrate: true, t, calc: session.execChange, progress: planProgress(round) });
            if (!session.pending || round > CALC_ROUNDS) break;
            try { await session.fill(); } catch { plan = planWith(s, { migrate: true, t, calc: session.execChange, progress: planProgress(round) }); break; }
            await step();
          }
        } finally { session?.close(); }
        await step();
      }
      migrate = plan;
    }

    progress({ step: 'reset' });
    const reset = planWith(s, { migrate: false, t, unlinkAll: true });
    await step();

    let migrateOut = null;
    if (migrate) {
      const oldModel = migrate.oldModel;
      const items = (migrate.dropped?.length ?? 0) + (migrate.warnings?.length ?? 0) + (migrate.coms?.length ?? 0);
      progress({ step: 'paths', done: 0, total: items });
      const oldFull = oldModel ? fullValues(oldModel, s.old?.values ?? {}) : {};
      const a = changePaths(oldModel, oldFull, { dropped: migrate.dropped, coms: migrate.coms, progress: ({ done }) => progress({ step: 'paths', done, total: items }) });
      const w = changePaths(oldModel, oldFull, { dropped: migrate.warnings, progress: ({ done }) => progress({ step: 'paths', done: a.dropped.length + a.coms.length + done, total: items }) });
      migrateOut = { mapped: migrate.mapped.length, dropped: a.dropped, warnings: w.dropped, coms: withLinks(a.coms, s.d, oldModel), comSettings: migrate.comSettings, unlink: migrate.unlink };
      await step();
    }
    const resetOut = { coms: withLinks(reset.coms, s.d, reset.oldModel), comSettings: reset.comSettings, unlink: reset.unlink, links: countLinks(s.d.links) };

    const from = { pid: s.d.pid ?? null, appId: s.d.appId ?? null, number: s.oldTemplate?.number ?? null, version: s.oldTemplate?.version ?? null };
    const to = { pid: s.pid, appId: s.appId, number: s.newTemplate?.number ?? null, version: s.newTemplate?.version ?? null };
    const { ticket, expiresAt } = putTicket({
      prj, dev, stamp: stampOf({ ...s, to }), from, to, lang: s.lang, setting: s.setting, number: s.oldTemplate?.number ?? null, maker: s.maker,
      plans: { migrate: migrate ? planOnly(migrate) : null, reset: planOnly(reset) },
    });
    return { ticket, expiresAt, compat: s.compat, ways, from, to, variants: { migrate: migrateOut, reset: resetOut } };
  }

  const changeWithTicket = (prj, dev, body, opts) => runSteps(changeWithTicketSteps(prj, dev, body, opts));
  function* changeWithTicketSteps(prj, dev, { ticket, variant } = {}, { t, lang } = {}) {
    if (variant !== 'migrate' && variant !== 'reset') throw new StoreError(400, N_('Unbekannte Variante des Wechsels.'));
    const tk = typeof ticket === 'string' ? tickets.get(ticket) : null;
    const own = !!tk && tk.prj === prj && tk.dev === dev;
    if (own && tk.expires > clock() && variant === 'migrate' && !tk.plans.migrate) throw impossibleError();
    if (own) tickets.delete(ticket);
    if (!own || tk.expires <= clock()) throw staleError();
    if (lang && tk.lang && lang !== tk.lang) throw staleError();
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (!publicIndex(prj).find((e) => e.id === tk.to.pid)?.apps?.some((a) => a.id === tk.to.appId)) throw staleError();
    const old = d.appId ? readState(prj, d) ?? {} : {};
    const known = tk.number !== null ? knownVersions(prj, tk.maker, tk.number) : [];
    if (stampOf({ prj, p, d, old, to: tk.to, setting: tk.setting, known }) !== tk.stamp) throw staleError();
    const plan = tk.plans[variant];
    const at = nextAt(old?.savedAt, old?.changedAt);
    return yield* guardedSteps('changeApplication', changeApplicationSteps)(prj, dev, { pid: tk.to.pid, appId: tk.to.appId, unlinkDropped: true }, { t, lang, planned: { ...plan, next: { ...plan.next, savedAt: at, changedAt: at }, p, d } });
  }

  async function changeWithTicketPaced(prj, dev, body = {}, { t, lang, progress = () => {}, paced = true, hold = null } = {}) {
    if (appChanging.has(prj)) throw appChangeBusy();
    appChanging.add(prj);
    appChangeRun.prj = prj;
    const recorded = !!ctx.historyRecording?.(prj);
    const pause = async (phase) => {
      progress({ step: phase });
      if (paced) {
        appChangeRun.prj = null;
        try { await tick(); await tick(); await hold?.(phase); } finally { appChangeRun.prj = prj; }
      }
      if (recorded && !ctx.historyRecording(prj)) throw abortedError();
    };
    try {
      await pause('prepare');
      return await runStepsPaced(changeWithTicketSteps(prj, dev, body, { t, lang }), pause);
    } finally {
      appChanging.delete(prj);
      if (appChangeRun.prj === prj) appChangeRun.prj = null;
      ctx.factsAfterAppChange?.(prj);
    }
  }

  const commitDeviceState = (prj, dev, p, nextState) => runSteps(commitDeviceStateSteps(prj, dev, p, nextState));
  function* commitDeviceStateSteps(prj, dev, p, nextState) {
    xmlStageValues(p, dev, { values: nextState?.values ?? {}, ...(nextState?.changedAt && { changedAt: nextState.changedAt }) });
    yield* saveProjectSteps(p);
    if (nextState) {
      const { values: _v, valuesSchema: _s, savedAt, changedAt: _c, valuesStamp: _t, ...view } = nextState;
      writeView(prj, dev, view, { savedAt });
    }
  }

  return { changeApplication, changeWithTicket, changeWithTicketPaced, checkApplication, commitDeviceState, loadDeviceModel, loadTemplate };
}
