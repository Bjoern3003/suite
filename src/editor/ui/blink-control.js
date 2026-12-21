const POLL_MS = 1000;

export function createBlinkControl({ api, shown = () => true, onFinish = () => {}, onError = () => {}, pollMs = POLL_MS } = {}) {
  const st = { job: null, busy: false, timer: null, destroyed: false, finished: null };
  const listeners = new Set();
  const notify = () => { for (const fn of [...listeners]) { try { fn(); } catch { } } };
  const running = () => st.job?.state === 'running';

  function finish(job) {
    if (st.finished === job.id) return;
    st.finished = job.id;
    try { onFinish(job); } catch { }
  }
  function adopt(job) {
    st.job = job;
    if (job.state !== 'running') finish(job);
    notify();
  }
  function schedule() {
    clearTimeout(st.timer);
    st.timer = null;
    if (st.destroyed || !running()) return;
    st.timer = setTimeout(poll, pollMs);
  }
  async function poll() {
    st.timer = null;
    if (st.destroyed || !running()) return;
    if (!shown()) { await leave(); return; }
    try {
      const v = await api().blink.latest();
      if (st.destroyed) return;
      if (v && v.id === st.job?.id) adopt(v);
      else adopt({ ...st.job, state: 'error', error: { code: 'lost', detail: '' }, restored: null });
    } catch (e) {
      if (st.destroyed) return;
      void e;
    }
    schedule();
  }

  async function start(address, { project = null, from = 'device' } = {}) {
    if (st.busy || running()) return false;
    st.busy = true;
    notify();
    try {
      st.finished = null;
      st.job = await api().blink.start(address, { project, from });
    } catch (e) {
      st.busy = false;
      notify();
      onError(e);
      return false;
    }
    st.busy = false;
    notify();
    schedule();
    return true;
  }
  async function stop() {
    if (!running() || st.busy) return;
    st.busy = true;
    notify();
    try { adopt(await api().blink.cancel(st.job.id)); } catch (e) { onError(e); }
    st.busy = false;
    notify();
    schedule();
  }
  async function leave() {
    if (!running()) return;
    const id = st.job.id;
    try { adopt(await api().blink.cancel(id)); } catch { }
    schedule();
  }

  return {
    start, stop, leave,
    job: () => st.job,
    running,
    busy: () => st.busy,
    address: () => (running() ? st.job.address : null),
    blinks: (address) => running() && st.job.address === address,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    destroy() { st.destroyed = true; clearTimeout(st.timer); st.timer = null; listeners.clear(); },
  };
}
