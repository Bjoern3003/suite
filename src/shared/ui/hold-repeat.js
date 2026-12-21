
export const HOLD_INTERVAL_MS = 200;
export const HOLD_DELAY_MS = 500;
export const HOLD_COMMIT_MS = 400;

const thenable = (r) => !!r && typeof r.then === 'function';

export function createHolder({ delay = HOLD_DELAY_MS, interval = HOLD_INTERVAL_MS } = {}) {
  let cur = null;
  const stop = (c) => {
    clearTimeout(c.timer);
    c.timer = null;
    c.dead = true;
    if (cur === c) cur = null;
    if (c.stepped) { c.stepped = false; c.onEnd?.(); }
  };
  const once = (c) => {
    const r = c.run(true);
    if (r !== false) c.stepped = true;
    return r;
  };
  const after = (c, r, ms) => {
    if (thenable(r)) Promise.resolve(r).catch(() => {}).then(() => { if (!c.dead) schedule(c, ms); });
    else schedule(c, ms);
  };
  const schedule = (c, ms) => {
    c.timer = setTimeout(() => {
      c.timer = null;
      if (c.dead) return;
      if (!c.alive()) { stop(c); return; }
      let r;
      try { r = once(c); } catch (err) { stop(c); throw err; }
      if (r === false) { stop(c); return; }
      after(c, r, interval);
    }, ms);
  };
  return {
    begin({ run, onEnd = null, alive = () => true }) {
      if (cur) stop(cur);
      const c = { run, onEnd, alive, stepped: false, timer: null, dead: false };
      cur = c;
      let r;
      try { r = once(c); } catch (err) { cur = null; c.dead = true; throw err; }
      if (r === false) { c.dead = true; cur = null; return null; }
      after(c, r, delay);
      return c;
    },
    end(token) { if (token && !token.dead) stop(token); },
    get active() { return !!cur; },
  };
}

export function holdRepeat(btn, run, { onEnd = null, holder = createHolder() } = {}) {
  const doc = btn.ownerDocument;
  const win = doc.defaultView;
  const life = new AbortController();
  let press = null;
  let skip = false;
  let token = null;
  const endPress = () => { press?.abort(); press = null; };
  const stop = () => { holder.end(token); token = null; };

  btn.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || btn.disabled) return;
    const focus = doc.activeElement;
    if (focus && focus !== btn && btn.parentElement?.parentElement?.contains(focus)) e.preventDefault();
    endPress();
    stop();
    press = new AbortController();
    const opts = { capture: true, signal: press.signal };
    skip = true;
    doc.addEventListener('mouseup', (ev) => {
      if (ev.button !== 0) return;
      skip = btn.contains(ev.target);
      endPress();
      stop();
    }, opts);
    doc.addEventListener('mousemove', (ev) => { if (ev.buttons === 0) { skip = false; endPress(); stop(); } }, opts);
    win?.addEventListener('blur', () => { skip = false; endPress(); stop(); }, { signal: press.signal });
    btn.addEventListener('mouseleave', stop, { signal: press.signal });
    token = holder.begin({ run, onEnd, alive: () => btn.isConnected && !btn.disabled });
  }, { signal: life.signal });

  btn.addEventListener('click', () => {
    if (skip) { skip = false; return; }
    run(false);
  }, { signal: life.signal });

  return { destroy() { life.abort(); endPress(); stop(); } };
}

export function holdKeys(input, step, { onEnd = null, holder = createHolder(), alive = null } = {}) {
  const life = new AbortController();
  let key = null;
  let token = null;
  const stop = () => { key = null; holder.end(token); token = null; };
  const live = alive ?? (() => input.isConnected && input.ownerDocument.activeElement === input);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    if (e.repeat) return;
    const dir = e.key === 'ArrowUp' ? 1 : -1;
    key = e.key;
    token = holder.begin({ run: (held) => step(dir, held), onEnd, alive: live });
    if (!token) { key = null; token = null; }
  }, { signal: life.signal });
  input.addEventListener('keyup', (e) => { if (e.key === key) stop(); }, { signal: life.signal });
  input.addEventListener('blur', stop, { signal: life.signal });
  return { destroy() { life.abort(); stop(); } };
}

export function deferredCommit(commit, delay = HOLD_COMMIT_MS) {
  let timer = null;
  let dirty = false;
  const clear = () => { clearTimeout(timer); timer = null; };
  const flush = () => {
    clear();
    if (!dirty) return false;
    dirty = false;
    commit();
    return true;
  };
  return {
    touch(mode = 'soon') {
      dirty = true;
      clear();
      if (mode === 'now' || (mode === 'soon' && delay <= 0)) flush();
      else if (mode === 'soon') timer = setTimeout(flush, delay);
    },
    flush,
    cancel() { clear(); dirty = false; },
    get pending() { return dirty; },
  };
}
