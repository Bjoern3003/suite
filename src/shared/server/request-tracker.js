export const QUIET_MS = 1000;
export const QUIET_MAX_MS = 8000;
export function trackRequests(server, { now = () => Date.now() } = {}) {
  let active = 0;
  let last = now();
  server.on('request', (req, res) => {
    if (String(req.url ?? '').split('?')[0] === '/api/events') return;
    active++;
    last = now();
    res.once('close', () => { active--; last = now(); });
  });
  return {
    get active() { return active; },
    idle({ quietMs = QUIET_MS, maxMs = QUIET_MAX_MS, step = 50 } = {}) {
      const end = now() + maxMs;
      return new Promise((resolve) => {
        const check = () => {
          if ((active === 0 && now() - last >= quietMs) || now() >= end) return resolve(active === 0);
          setTimeout(check, step);
        };
        check();
      });
    },
  };
}
