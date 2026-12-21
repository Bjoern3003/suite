import { createHash } from 'node:crypto';

export const keyIdOf = (key) => createHash('sha256').update(Buffer.from(key)).digest('hex').slice(0, 16);

const USE_FRESH_MS = 9000;

export function createRoutingSecure({ projects, keyring = null, projectOf = () => null, secured = null, log = null, ttlMs = 2000, confirmMs = 10000, now = Date.now }) {
  let session = null;
  const cache = new Map();
  let failed = false;
  const fromProject = (id) => {
    if (!id) return null;
    try {
      if (!projects.exists(id)) return null;
      if (projects.backboneModeOf(id) === 'off') return { off: true };
      const k = projects.backboneKeyOf(id);
      return k ? { key: k } : null;
    } catch { return null; }
  };
  const isLocked = (id) => { try { return projects.exists(id) && projects.lockState(id)?.locked === true; } catch { return false; } };
  const nameOf = (id) => { try { return projects.listProjects().find((x) => x.id === id)?.name ?? id; } catch { return id; } };
  const fromKeyring = () => { try { return keyring?.backboneKey?.() ?? null; } catch { return null; } };
  const resolve = (forId = null) => {
    const id = forId ?? projectOf() ?? null;
    const lockedNow = !!id && isLocked(id);
    const hit = cache.get(id);
    if (hit && hit.lockedNow === lockedNow && now() - hit.t < ttlMs) return hit;
    const p = fromProject(id);
    const off = p?.off === true;
    const pk = p?.key ?? null;
    const kk = off || pk ? null : fromKeyring();
    const key = off ? null : (pk ?? kk ?? session?.key ?? null);
    const entry = { t: now(), id, lockedNow, key, off, locked: !p && lockedNow, source: !key ? null : pk ? 'project' : kk ? 'keyring' : 'session' };
    cache.set(id, entry);
    while (cache.size > 16) cache.delete(cache.keys().next().value);
    return entry;
  };
  const cardOf = (tg) => String(tg?.key ?? '').replace(/^routing:/, '');
  const allowed = (tg) => !tg || !secured || secured(tg);
  return {
    key(tg) {
      const r = resolve(tg?.project ?? null);
      if (!r.key || !allowed(tg)) return null;
      if (tg && r.source === 'session' && session) {
        const t = now();
        const card = cardOf(tg);
        if (session.use?.card !== card) session.use = { card, since: t, last: t }; else session.use.last = t;
      }
      return r.key;
    },
    missingFor: (tg) => { const r = resolve(tg?.project ?? null); return !r.key && !r.off && !!secured && secured(tg) === true; },
    offByProject: () => resolve().off,
    lockedProject() {
      const r = resolve();
      return r.locked && !r.key ? { id: r.id, name: nameOf(r.id) } : null;
    },
    unconfirmed() {
      const r = resolve();
      const u = session?.use;
      if (r.source !== 'session' || !session || session.confirmed || !u) return null;
      const t = now();
      return t - u.last <= USE_FRESH_MS && t - u.since > confirmMs ? { card: u.card } : null;
    },
    rememberFailed: () => failed,
    setSessionKey(key, { remember = null } = {}) {
      session = key ? { key: Uint8Array.from(key), remember: typeof remember === 'function' ? remember : null, confirmed: false, use: null } : null;
      failed = false;
      cache.clear();
    },
    hasSessionKey: () => !!session,
    confirmed(keyId) {
      if (!session || keyIdOf(session.key) !== keyId) return;
      session.confirmed = true;
      if (!session.remember) return;
      const run = session.remember;
      session.remember = null;
      try { run(); } catch (e) {
        failed = true;
        try { log?.(`Backbone Key nicht im Schlüsselbund gemerkt: ${e?.code ?? e?.name ?? 'Fehler'} ${String(e?.message ?? '').slice(0, 200)}`); } catch { }
      }
      cache.clear();
    },
  };
}
