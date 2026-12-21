import { t, tn, N_ } from '../../shared/ui/i18n.js';
import { el } from '../../shared/ui/dom.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { viewStorage } from '../../shared/platform/view-storage.js';
import { createRunToggle } from './run-toggle.js';

export const RUN_STATE_KEY = 'openknx.testsuite.run';
const WAIT_MS = 20000;
const RETRY_MS = 2000;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readSaved(prj) {
  try { const all = JSON.parse(viewStorage().getItem(RUN_STATE_KEY) ?? '{}'); const e = isObj(all) ? all[prj] : null; return isObj(e) && typeof e.run === 'string' && typeof e.test === 'string' ? e : null; } catch { return null; }
}
function writeSaved(prj, entry) {
  try {
    const all = JSON.parse(viewStorage().getItem(RUN_STATE_KEY) ?? '{}');
    const next = isObj(all) ? all : {};
    if (entry) next[prj] = entry; else delete next[prj];
    viewStorage().setItem(RUN_STATE_KEY, JSON.stringify(next));
  } catch { }
}

export function runErrorText(error) {
  const msg = String(error?.message ?? '');
  const head = error?.code === 'connectionLost' ? t('Die Verbindung zum Bus ist während des Tests abgebrochen.') : t('Der Test konnte keine Verbindung zum Bus aufbauen.');
  return msg ? `${head} ${msg}` : head;
}

export function createTestRunControl({ api, registry, setStatus = () => {}, note = () => {}, onlineRuns = null, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) } }) {
  const runs = api?.diagnostics?.testRuns;
  const projects = new Map();
  const subs = new Set();
  const toggles = new Map();
  let alive = true;
  const notify = () => { for (const fn of [...subs]) fn(); };
  const proj = (prj) => { if (!projects.has(prj)) projects.set(prj, { prj, stand: null, testId: null, sig: '', starting: false, cancelStart: false, watching: false, ac: null, handle: null, online: null, restored: false, shownError: '' }); return projects.get(prj); };
  const running = (P) => P.starting || P.stand?.state === 'running';

  const stepsOf = (P, testId) => { const cell = P.handle?.testOf(testId); return cell?.state === 'ready' ? cell.test.steps : null; };
  const needHandle = (P) => { P.handle ??= registry.acquire(P.prj); return P.handle; };
  const dropHandle = (P) => { if (P.handle && !running(P)) { P.handle.release?.(); P.handle = null; } };

  function stopPoll(P) { P.ac?.abort(); P.ac = null; }
  function setOnline(P, on) {
    if (!onlineRuns) return;
    if (on && !P.online) { P.online = { prj: P.prj, dev: null, reason: N_('Ein Test läuft gerade') }; onlineRuns.add(P.online); } else if (!on && P.online) { onlineRuns.delete(P.online); P.online = null; }
  }
  function adopt(P, stand) {
    P.stand = stand;
    setOnline(P, running(P));
    if (stand.state === 'running') P.watching = true;
    if (stand.state !== 'running') {
      if (P.watching) {
        P.watching = false;
        const skipped = (stand.steps ?? []).filter((x) => x.state === 'suspended').length;
        if (skipped) note(tn(skipped, '1 Element suspendiert – nicht ausgeführt.', '{n} Elemente suspendiert – nicht ausgeführt.'));
      }
      writeSaved(P.prj, null);
      if (stand.error && P.shownError !== stand.id) { P.shownError = stand.id; setStatus(runErrorText(stand.error), true); }
      if (!P.sig && P.testId) { const steps = currentSteps(P.prj, P.testId); if (steps) P.sig = JSON.stringify(steps); }
      dropHandle(P);
    }
    notify();
  }
  async function poll(P, run) {
    stopPoll(P);
    const ac = new AbortController();
    P.ac = ac;
    while (alive && !ac.signal.aborted && P.stand?.id === run && P.stand.state === 'running') {
      try {
        const next = await runs.get(run, { since: P.stand.rev, wait: WAIT_MS, signal: ac.signal });
        if (ac.signal.aborted) return;
        if (next?.id === run) adopt(P, next);
      } catch (e) {
        if (ac.signal.aborted) return;
        if (e?.status === 404) { P.stand = null; setOnline(P, false); writeSaved(P.prj, null); dropHandle(P); notify(); return; }
        await new Promise((r) => {
          let h = null;
          const done = () => { timers.clear(h); ac.signal.removeEventListener('abort', done); r(); };
          ac.signal.addEventListener('abort', done);
          h = timers.set(done, RETRY_MS);
        });
      }
    }
  }

  async function restore(P) {
    const saved = readSaved(P.prj);
    if (!saved || !runs) return;
    try {
      const latest = await runs.latest(P.prj);
      if (!alive || P.stand || P.starting || latest?.id !== saved.run || latest.state !== 'running') { if (latest?.id === saved.run) writeSaved(P.prj, null); return; }
      P.testId = saved.test;
      needHandle(P).load?.(saved.test);
      P.sig = '';
      adopt(P, latest);
      poll(P, latest.id);
    } catch { }
  }

  const ready = async (P, testId) => {
    const h = needHandle(P);
    const wait = async (busy) => { while (alive && !P.cancelStart && busy()) await new Promise((r) => { timers.set(r, 20); }); };
    await wait(() => h.status === 'loading');
    if (h.testOf(testId) === null) h.load?.(testId);
    await wait(() => h.testOf(testId)?.state === 'loading');
    return h.flush?.();
  };
  async function start(prj, testId) {
    const P = proj(prj);
    if (!testId || !runs || running(P) || !alive) return false;
    stopPoll(P);
    P.starting = true;
    P.cancelStart = false;
    P.testId = testId;
    P.stand = null;
    P.sig = '';
    notify();
    try {
      globalThis.document?.activeElement?.blur?.();
      await new Promise((r) => { timers.set(r, 0); });
      const saved = await ready(P, testId);
      if (P.cancelStart || !alive) return false;
      if (saved === false) return false;
      const steps = stepsOf(P, testId);
      if (!steps) {
        const why = P.handle.testOf(testId)?.error || P.handle.error || t('Der Test konnte nicht geladen werden.');
        setStatus(t('Der Test konnte nicht gestartet werden: {grund}', { grund: why }), true);
        return false;
      }
      if (!steps.length) return false;
      const sig = JSON.stringify(steps);
      let stand = await runs.start(prj, steps);
      writeSaved(prj, { run: stand.id, test: testId });
      const stopped = P.cancelStart;
      if (stopped) {
        try { stand = await runs.cancel(stand.id); } catch (e) { setStatus(t('Der Test konnte nicht angehalten werden: {grund}', { grund: String(e?.message ?? e) }), true); }
      }
      P.sig = sig;
      P.starting = false;
      P.watching = true;
      adopt(P, stand);
      if (stand.state === 'running') poll(P, stand.id);
      return !stopped;
    } catch (e) {
      P.starting = false;
      if (!P.cancelStart) setStatus(t('Der Test konnte nicht gestartet werden: {grund}', { grund: String(e?.message ?? e) }), true);
      return false;
    } finally {
      if (P.starting) P.starting = false;
      if (!running(P)) dropHandle(P);
      notify();
    }
  }
  async function stop(prj) {
    const P = proj(prj);
    if (P.starting) { P.cancelStart = true; return; }
    const id = P.stand?.id;
    if (!id || P.stand.state !== 'running') return;
    try { adopt(P, await runs.cancel(id)); } catch (e) { setStatus(t('Der Test konnte nicht angehalten werden: {grund}', { grund: String(e?.message ?? e) }), true); }
  }

  function stateOf(prj, testId) {
    if (!runs) return null;
    const P = proj(prj);
    if (!P.restored) { P.restored = true; restore(P); }
    const busy = running(P);
    if (!P.stand && !P.starting) return { run: null, locked: false, running: false, blocked: false };
    if (P.testId !== testId) return { run: null, locked: false, running: false, blocked: busy };
    if (busy) return { run: P.stand ? shown(P) : null, locked: true, running: true, blocked: false };
    const steps = currentSteps(prj, testId);
    if (steps && P.sig && JSON.stringify(steps) !== P.sig) { P.stand = null; P.sig = ''; return { run: null, locked: false, running: false, blocked: false }; }
    return { run: P.stand ? shown(P) : null, locked: false, running: false, blocked: false };
  }
  const shown = (P) => (P.stand.state === 'running' ? P.stand.steps : P.stand.steps.filter((s) => s.state !== 'pending'));
  const currentSteps = (prj, testId) => { const c = (projects.get(prj)?.handle ?? registry.peek?.(prj))?.testOf(testId); return c?.state === 'ready' ? c.test.steps : null; };

  const why = (prj, testId, hasSteps) => {
    const s = stateOf(prj, testId);
    if (s?.running) return { running: true, disabled: false, title: t('Test stoppen') };
    if (s?.blocked) return { running: false, disabled: true, title: t('Im Projekt läuft bereits ein Test.') };
    if (!hasSteps) return { running: false, disabled: true, title: t('Der Test hat keine Elemente.') };
    return { running: false, disabled: false, title: t('Test starten') };
  };
  const hasStepsNow = (prj, testId) => !!currentSteps(prj, testId)?.length;

  function tools({ prj, testId, slot = 'upper' }) {
    if (!runs) return [];
    const key = `${prj}|${slot}`;
    let item = toggles.get(key);
    if (!item) {
      let tip = '';
      const toggle = createRunToggle({ action: 'test-run', startText: t('Test starten'), stopText: t('Test stoppen'), startTitle: t('Test starten'), stopTitle: t('Test stoppen'), onStart: () => start(prj, item.testId), onStop: () => stop(prj) });
      toggle.element.dataset.fitPrio = '3';
      const wrap = el('span', 'tool-run-wrap', {}, toggle.element);
      setTip(wrap, () => tip, { at: 'element' });
      item = { toggle, wrap, testId, setTip: (x) => { tip = x; } };
      toggles.set(key, item);
    }
    item.testId = testId;
    const w = testId ? why(prj, testId, hasStepsNow(prj, testId)) : { running: false, disabled: true, title: t('Kein Test geöffnet.') };
    item.setTip(w.title);
    item.toggle.update({ running: w.running, disabled: w.disabled, title: w.title });
    item.toggle.element.removeAttribute('title');
    if (w.disabled) item.toggle.element.setAttribute('aria-description', w.title); else item.toggle.element.removeAttribute('aria-description');
    return [item.wrap];
  }
  function menuItems(prj, testId) {
    const w = why(prj, testId, hasStepsNow(prj, testId));
    return [w.running ? { action: 'stop', icon: 'stop', label: t('Test stoppen') } : { action: 'run', icon: 'play', label: t('Test starten'), disabled: w.disabled, ...(w.disabled && { title: w.title }) }];
  }
  function onMenu(prj, testId, action) {
    if (!prj) return;
    if (action === 'run') start(prj, testId); else if (action === 'stop') stop(prj);
  }

  return {
    stateOf,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    tools, menuItems, onMenu, start, stop,
    destroy() { alive = false; for (const P of projects.values()) { stopPoll(P); setOnline(P, false); P.handle?.release?.(); P.handle = null; } subs.clear(); },
  };
}
