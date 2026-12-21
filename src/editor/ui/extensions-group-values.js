import { t, tn, uiLang } from '../../shared/ui/i18n.js';
import { iaText } from '../../shared/core/knxip.js';
import { normalizeDpt } from '../../shared/core/dpt-spec.js';
import { dptById } from '../../shared/core/group-addresses.js';
import { writeMenuItems, writeOptions, createHoldWriter } from '../../shared/ui/ga-write-menu.js';
import { telegramValue } from '../core/group-monitor.js';

export function createGroupValues({ ctx, st, pane, api, status, isDestroyed, onCleanup }) {
  const lv = () => ctx.diagnostics?.lastValues ?? null;
  let dptList = null;
  let dptAsked = false;
  const loadDpts = () => {
    if (dptAsked || !api().projects?.dpts) return;
    dptAsked = true;
    Promise.resolve(api().projects.dpts(st.prj)).then((l) => { dptList = l; emitValues(null); }, () => {});
  };
  const valueListeners = new Set();
  const emitValues = (keys) => { for (const fn of [...valueListeners]) { try { fn(keys); } catch (e) { console.error(e); } } };
  let valuesOff = null;
  let valuesTimer = null;
  const onVisible = () => { if (!globalThis.document?.hidden) pollValues(true); };
  const stopValues = () => { valuesOff?.(); valuesOff = null; clearInterval(valuesTimer); valuesTimer = null; globalThis.document?.removeEventListener('visibilitychange', onVisible); };
  const HIDDEN_POLL_MS = 20000;
  let lastPoll = -Infinity;
  const pollValues = (force = false) => {
    if (isDestroyed() || !lv()) return;
    const hidden = !!(pane && pane.hidden) || !!globalThis.document?.hidden;
    const now = Date.now();
    if (hidden && !force && now - lastPoll < HIDDEN_POLL_MS) return;
    lastPoll = now;
    Promise.resolve(lv().sync(st.prj)).catch(() => {});
  };
  const dptCodableOf = (dpt) => !!ctx.diagnostics?.dptCodable?.(dpt);
  const holdWriter = createHoldWriter((...a) => ctx.diagnostics?.writeValues?.(...a));
  const writeTargets = (gas) => {
    const list = gas.filter((g, i) => Number.isInteger(g?.number) && g.number > 0 && gas.findIndex((x) => x?.number === g.number) === i);
    if (!list.length) return null;
    const kinds = new Set(list.map((g) => normalizeDpt(g.dpt) ?? ''));
    return { nums: list.map((g) => g.number), dpt: kinds.size === 1 ? normalizeDpt(list[0].dpt) : null, mixed: kinds.size > 1, label: list.length === 1 ? [list[0].address, list[0].name].filter(Boolean).join(' ') : tn(list.length, '{n} Gruppenadresse', '{n} Gruppenadressen') };
  };
  const groupValues = {
    get available() { return !!lv(); },
    get(gas = []) {
      const out = new Map();
      const l = lv();
      if (!l) return out;
      loadDpts();
      for (const g of gas) {
        const e = Number.isInteger(g?.number) ? l.entry(st.prj, g.number) : null;
        if (!e) continue;
        const values = g.dpt ? dptById(dptList, normalizeDpt(g.dpt))?.values ?? null : null;
        const v = telegramValue({ service: e.service, data: e.data }, g.dpt || null, values, uiLang());
        out.set(g.address, { text: v.text, raw: e.data, time: e.time, source: Number.isInteger(e.src) ? iaText(e.src) : String(e.src ?? ''), service: e.service });
      }
      return out;
    },
    onChange(fn) {
      if (typeof fn !== 'function' || !lv()) return () => {};
      valueListeners.add(fn);
      loadDpts();
      if (!valuesOff) {
        valuesOff = lv().onChange((prj, keys) => { if (prj === st.prj) emitValues(keys); });
        valuesTimer = setInterval(() => pollValues(), 1500);
        globalThis.document?.addEventListener('visibilitychange', onVisible);
      }
      pollValues(true);
      return () => {
        valueListeners.delete(fn);
        if (!valueListeners.size) stopValues();
      };
    },
    get canRead() { return typeof ctx.diagnostics?.readValues === 'function'; },
    async read(gas = []) {
      const nums = [...new Set(gas.map((g) => (typeof g === 'number' ? g : g?.number)).filter((n) => Number.isInteger(n) && n > 0))];
      if (!nums.length || !groupValues.canRead) return 0;
      const sent = await ctx.diagnostics.readValues(st.prj, nums);
      setTimeout(() => pollValues(true), 400);
      return sent ?? 0;
    },
    get canWrite() { return !ctx.config?.features?.singleProject && typeof ctx.diagnostics?.writeValues === 'function'; },
    writeItems(gas = []) {
      if (!groupValues.canWrite) return [];
      const w = writeTargets(gas);
      if (!w) return [];
      loadDpts();
      return writeMenuItems(w, { dpts: dptList, codable: dptCodableOf, press: (raw) => holdWriter.press(st.prj, w.nums, w.dpt, raw), release: (raw) => holdWriter.release(raw) });
    },
    async write(gas = [], action = '') {
      const w = groupValues.canWrite && action.startsWith('writevalue:') ? writeTargets(gas) : null;
      if (!w || !w.nums.length || w.mixed || !w.dpt) return;
      const opts = writeOptions(action.slice('writevalue:'.length), w, { dpts: dptList, codable: dptCodableOf });
      if (opts) await ctx.diagnostics.writeValues(st.prj, w.nums, opts);
    },
    get canStart() { return typeof ctx.diagnostics?.startMonitorFor === 'function'; },
    async startMonitor() {
      if (!groupValues.canStart) return false;
      const r = await ctx.diagnostics.startMonitorFor(st.prj);
      if (r === 'running') status(t('Gruppenmonitor läuft bereits.'));
      else if (r === 'cloud') status(t('Dieses Projekt sendet über die KNX Cloud – ein lokaler Gruppenmonitor ist nicht nötig.'));
      if (r) setTimeout(() => pollValues(true), 400);
      return !!r;
    },
    get canClear() { return typeof lv()?.clear === 'function' && typeof api().projects?.clearLastValues === 'function'; },
    async clear() {
      if (!groupValues.canClear) return false;
      try { return await lv().clear(st.prj); } catch { status(t('Die Werte konnten nicht geleert werden.')); return false; }
    },
  };
  onCleanup(() => { stopValues(); valueListeners.clear(); });
  return groupValues;
}
