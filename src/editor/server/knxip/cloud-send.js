import { parseCemi } from '../../../shared/core/cemi.js';
import { forTarget, openToolLink } from './tool-link.js';

const HOLD_MS = 6000;

export function createCloudSend({ bus, multicastOf = null, reserved = null, onResponse = null, holdMs = HOLD_MS }) {
  let open = null;
  let queue = Promise.resolve();

  function drop(s = open) {
    if (!s || open !== s) return;
    open = null;
    clearTimeout(s.timer);
    s.off?.();
    s.lease.release();
  }
  async function connection(project, key, group) {
    if (open?.project === project && open.key === key && open.group === group) { clearTimeout(open.timer); return open; }
    drop();
    const lease = await bus.acquire({ key, forIa: forTarget(null, null, group ?? multicastOf?.(project) ?? null, project) });
    const s = { project, key, group, lease, off: null, timer: null, reads: new Set() };
    open = s;
    try {
      const { link } = await openToolLink(bus, { reserved, project });
      s.off = link.listen((cemi) => {
        const t = parseCemi(cemi);
        if (t?.kind === 'ind' && t.group && t.service === 'response' && s.reads.delete(t.dst)) onResponse?.(s.project, t);
      }, () => drop(s));
    } catch (e) { drop(s); throw e; }
    return s;
  }
  async function run({ project, key, group = null, ga, service, data = [], small = false }) {
    const s = await connection(project, key, group);
    try {
      if (service === 'read') s.reads.add(ga);
      await bus.send({ ga, service, data, small, project });
    } catch (e) { drop(s); throw e; }
    s.timer = setTimeout(() => drop(s), holdMs);
    s.timer.unref?.();
  }
  return {
    send(o) { const p = queue.then(() => run(o)); queue = p.catch(() => {}); return p; },
    close() { drop(); },
  };
}
