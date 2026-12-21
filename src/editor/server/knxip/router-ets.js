import { iaText } from '../../../shared/core/knxip.js';
import { projectCouplersOf } from '../../../shared/core/apdu-discover.js';

export const READ_REMEMBERS_IN_PROJECT = true;

export function createRouterEts({ routerApdu = null } = {}) {
  const mem = new Map();
  const stale = new Set();
  const keyOf = (project, a) => `${project ?? ''}|${iaText(a)}`;
  const routerEts = (project, { persist = true } = {}) => ({
    last: (a) => mem.get(keyOf(project, a)) ?? (routerApdu && project ? routerApdu.get(project, iaText(a)) : null) ?? null,
    session: (a) => mem.get(keyOf(project, a)) ?? null,
    stored(a) { return stale.has(keyOf(project, a)) ? null : this.session(a); },
    remember(a, v) {
      stale.delete(keyOf(project, a));
      mem.set(keyOf(project, a), v);
      if (persist && routerApdu && project) routerApdu.remember(project, iaText(a), v);
    },
  });
  routerEts.forRead = (project) => routerEts(project, { persist: READ_REMEMBERS_IN_PROJECT });
  routerEts.markStale = (project, a) => { stale.add(keyOf(project, a)); };
  return routerEts;
}

export function sourceSegmentKnown(link, project, lineKnown) {
  const src = link?.ia;
  if (typeof lineKnown !== 'function' || !project || link.routing === true || !Number.isInteger(src)) return null;
  const r = lineKnown(project, `${src >> 12}.${(src >> 8) & 15}`);
  return typeof r === 'boolean' ? r : null;
}

export { projectCouplersOf };
