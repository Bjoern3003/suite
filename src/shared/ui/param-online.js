import { N_ } from '../core/i18n.js';
import { copyValues } from '../platform/sandbox.js';
import { adoptUpdates, sameValues } from '../core/calc/script-write.js';
import { effectiveCharset } from '../core/charset.js';
import { activeParamRefs } from '../core/memory.js';
import * as i18n from './i18n.js';

export const fractionOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(1, v / 100) : null);

const CHANGED = N_('Das Gerät wurde währenddessen geändert, die Parameter wurden nicht übernommen. Die Befehle an das Gerät sind bereits ausgeführt.');
const LOCKED = N_('Das Gerät ist inzwischen gesperrt, die Parameter wurden nicht übernommen. Die Befehle an das Gerät sind bereits ausgeführt.');
const GONE = N_('Das Gerät ist nicht mehr geöffnet, die Parameter wurden nicht übernommen. Die Befehle an das Gerät sind bereits ausgeführt.');
const LATER = N_('Die Parameter werden übernommen, sobald das Programmieren des Geräts beendet ist.');
const BUSY = Symbol('Gerät wird programmiert');
const NOT_APPLIED = N_('Die Parameter wurden nicht übernommen. Die Befehle an das Gerät sind bereits ausgeführt.');
const UNSAVED = N_('Die Werte des Geräts konnten nicht gespeichert werden. Die Funktion wurde nicht ausgeführt, an das Gerät wurde nichts gesendet.');

export function createParamOnline(ctx, { redrawOf }) {
  const t = i18n.t;
  ctx.onlineRunning ??= (prj, dev = null) => [...(ctx.onlineRuns ?? [])].some((r) => r.prj === prj && (dev === null || dev === undefined || r.dev === dev));

  function gate(n, locked) {
    if (!ctx.config?.modules?.onlineBridge) return t('Online-Funktionen gibt es nur im OpenKNX Editor');
    if (n.online === 'ConnectionLess') return t('Verbindungslose Online-Funktionen werden noch nicht unterstützt');
    if (locked) return t('Bei gesperrtem Gerät oder Mehrfachauswahl nicht möglich');
    const st = ctx.S;
    if (st.onlineRun) return t('Eine Online-Funktion läuft gerade');
    const loaded = st.prj != null && st.dev != null ? ctx.projectDevice?.(st.prj, st.dev)?.loaded : null;
    if (!ctx.programOps?.track || !loaded?.address || !loaded?.application) return t('Nur mit programmiertem, verbundenem Gerät möglich');
    return null;
  }

  async function run(n, shown, b, stB = null, areaB = null, pageB = null) {
    const st = stB ?? ctx.S;
    if (st.onlineRun) return;
    const mine = { ctl: new AbortController(), prj: st.prj, dev: st.dev, waiting: true, hold: null, drop: null };
    st.onlineRun = mine;
    if (b) b.disabled = true;
    const runs = (ctx.onlineRuns ??= new Set());
    runs.add(mine);
    const unhold = ctx.deviceUndo?.hold?.(st);
    mine.hold = unhold;
    let runOp = null;
    let runKey = null;
    const commitOpen = async () => { if (ctx.hasPending?.(st)) await ctx.commitPending(st); };
    commitOpen();
    const saveFails = st.failCount ?? 0;
    let row = null;
    const say = (text, kind) => {
      const device = st === ctx.S ? '' : (ctx.projectDeviceTitle?.(st.prj, st.dev) ?? st.label ?? '');
      ctx.setStatus(device ? t('„{device}“: {text}', { device, text }) : text, kind);
    };
    const fail = (text) => say(t('Funktion „{name}“: {error}', { name: n.handler, error: text }), true);
    const repaint = (verwerfen = false) => { redrawOf(st, verwerfen); if (st !== ctx.S) ctx.onDeviceValuesChanged?.(st); };
    const release = (verwerfen = false) => { if (st.onlineRun === mine) st.onlineRun = null; repaint(verwerfen); };
    try {
      let bridge;
      try { bridge = await ctx.config.modules.onlineBridge(); } catch (e) { fail(String(e?.message ?? e)); return; }
      const label = { key: N_('Online-Funktion „{name}“ (Gerätebefehle bleiben)'), params: { name: shown } };
      const jump = { area: areaB ?? ctx.activeArea?.() ?? 'main', ...(pageB && { paramPage: pageB }) };
      row = ctx.programOps.track({ project: st.prj, device: { id: st.dev, label: ctx.projectDeviceTitle?.(st.prj, st.dev) ?? st.label ?? '' }, title: t('Gerätefunktion aufrufen'), type: 'online', onCancel: () => (mine.drop ? mine.drop() : mine.ctl.abort()) });
      ctx.showOps?.();
      repaint();
      let saved = true;
      do {
        await commitOpen();
        await ctx.deviceUndo?.settled?.(st);
        if (st.saveTimer || st.saveRun) saved = (await ctx.saveState?.(st)) !== false && saved;
      } while (ctx.deviceUndo?.unsettled?.(st) || ctx.hasPending?.(st));
      mine.waiting = false;
      const reported = (st.failCount ?? 0) !== saveFails;
      if (!saved || st.saveBlocked || reported) {
        release();
        row?.finish({ state: 'error', text: t(UNSAVED) });
        if (reported) say(t(UNSAVED), 'note'); else fail(t(UNSAVED));
        return;
      }
      runKey = `online:${Date.now()}`;
      const openOp = () => { runOp ??= ctx.deviceUndo?.opFor?.(st, { label, jump, mergeKey: runKey, keep: true, ambient: true }) ?? null; };
      openOp();
      const start = { appId: st.appId, values: copyValues(st.values) };
      let res;
      let lastText = '';
      try {
        res = await bridge.runOnlineButton({
          api: ctx.config.api, project: st.prj, device: st.dev, model: st.model, values: start.values, btn: n,
          activeRefs: activeParamRefs(st.model, start.values), charset: (ctx.charsetOf ? ctx.charsetOf(st) : effectiveCharset(st.model)).charset, lang: i18n.uiLang() === 'en' ? 'en' : 'de',
          onSession: (sess) => { if (sess?.source) row?.progress({ connection: sess.source }); },
          onState: (sess) => { if (Number.isInteger(sess?.maxApdu) && sess.maxApdu > 0) row?.progress({ apdu: sess.maxApdu }); },
          onProgress: (p) => { if (typeof p.text === 'string') lastText = p.text; row?.progress({ ...(p.text !== undefined && { text: p.text }), ...(p.value !== undefined && { fraction: fractionOf(p.value) }) }); }, signal: mine.ctl.signal,
        });
      } catch (e) {
        res = { started: true, updates: [], error: String(e?.message ?? e) };
      }
      const updates = res.updates ?? [];
      const gone = () => st.prj != null && !!ctx.deviceStateOf && ctx.deviceStateOf(st.prj, st.dev) !== st;
      const refused = () => (gone() ? GONE : st.readonly ? LOCKED : st.appId !== start.appId || !sameValues(start.values, st.values) || !updates.every(([r]) => st.model.params[r]) ? CHANGED : null);
      const ok = !res.lost && !res.canceled && !res.error;
      const report = (applied, why = null) => {
        if (why === NOT_APPLIED) {
          const before = res.lost ? t('Die Verbindung zur Online-Sitzung ging verloren.') : res.error ? (res.errorKey ? t(res.errorKey, res.errorParams) : res.error) : '';
          const text = before ? `${before} ${t(why)}` : t(why);
          row?.finish({ state: 'cancelled', text });
          say(text, 'note');
          return;
        }
        const kt = (text) => (applied ? t('{text} Die bis dahin gesetzten Parameter wurden übernommen.', { text }) : why ? `${text} ${t(why)}` : text);
        const done = (state, text) => row?.finish({ state, text: state === 'done' && lastText ? lastText : text });
        if (res.lost) { const x = t('Die Verbindung zur Online-Sitzung ging verloren.'); done('error', kt(x)); fail(kt(x)); }
        else if (res.canceled) { done('cancelled', kt(t('Abgebrochen. Bereits gesendete Befehle sind ausgeführt.'))); say(kt(t('Online-Funktion „{name}“ abgebrochen. Bereits gesendete Befehle sind ausgeführt.', { name: shown })), 'note'); }
        else if (res.error) { const x = res.errorKey ? t(res.errorKey, res.errorParams) : res.error; done('error', kt(x)); fail(kt(x)); }
        else if (why) { done('error', t(why)); fail(t(why)); }
        else done('done', t('Abgeschlossen'));
      };
      if (!updates.length) { release(); report(false); return; }

      const busy = () => !gone() && !!(st.busy || ctx.programOps?.busy?.(st.prj, st.dev));
      const whenFree = async () => {
        if (!busy()) return true;
        say(t(LATER), 'note');
        return new Promise((resolve) => {
          let off = null;
          let timer = null;
          const stop = (go) => { clearInterval(timer); off?.(); mine.drop = null; resolve(go); };
          mine.drop = () => stop(false);
          row?.progress({ text: t(LATER), cancelable: true });
          off = ctx.programOps?.subscribe?.(() => { if (!busy()) stop(true); });
          timer = setInterval(() => { if (!busy()) stop(true); }, 500);
        });
      };
      const changed = updates.map(([r]) => r);
      const adopt = () => {
        const why = refused();
        if (why) throw Object.assign(new Error(t(why)), { refused: why });
        adoptUpdates(st.model, st.values, updates, res.history);
      };
      const failed = (e) => { release(); report(false, e?.refused ?? null); if (!e?.refused) fail(String(e?.message ?? e)); };
      const g = ctx.linkGuard;
      let agreed = null;
      for (;;) {
        const why = (await whenFree()) ? refused() : NOT_APPLIED;
        if (why) { release(); report(false, why); return; }
        openOp();
        const hidden = g?.has(st) ? g.hidden(st, { ...st.values, ...Object.fromEntries(updates) }) : [];
        if (!hidden.length) break;
        const key = JSON.stringify(hidden.map((k) => [k.com, k.gas]));
        if (key !== agreed) {
          if (!(await g.confirm([{ st, hidden }]))) {
            release(true);
            report(false);
            if (ok) say(t(NOT_APPLIED), 'note');
            return;
          }
          agreed = key;
        }
        if (busy()) continue;
        try {
          const done = await g.commit(st, hidden, { label, hold: unhold, joinOp: runOp?.op, jump: { kind: 'params', ref: changed[0], area: jump.area, ...(jump.paramPage && { paramPage: jump.paramPage }) } }, () => { if (busy()) throw BUSY; adopt(); repaint(); });
          release();
          report(done !== false);
        } catch (e) { if (e === BUSY) continue; failed(e); }
        return;
      }
      const h = ctx.deviceUndo?.begin(st, { label, jump, ...(runOp && { mergeKey: runKey, keep: true }) });
      try { h?.touch(changed); adopt(); } catch (e) { failed(e); return; } finally { h?.end(); ctx.scheduleSave?.(st); }
      release();
      report(true);
    } catch (e) {
      const text = String(e?.message ?? e);
      try { release(); } catch { }
      row?.finish({ state: 'error', text });
      fail(text);
    } finally {
      if (st.onlineRun === mine) st.onlineRun = null;
      runs.delete(mine);
      runOp?.end();
      unhold?.();
      if (b) b.disabled = false;
    }
  }

  return { gate, run };
}
