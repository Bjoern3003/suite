
export const META_MAX = 2048;

const GEHEIM_RE = /pass|secret|token|key/i;
const PROTO_SCHLUESSEL = new Set(['__proto__', 'constructor', 'prototype']);

function saeubern(wert) {
  if (Array.isArray(wert)) return wert.map(saeubern);
  if (wert && typeof wert === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(wert)) if (!GEHEIM_RE.test(k) && !PROTO_SCHLUESSEL.has(k)) out[k] = saeubern(v);
    return out;
  }
  return wert;
}

const istSchlicht = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function cleanMeta(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    if (raw.length > META_MAX) return {};
    try { obj = JSON.parse(raw); } catch { return {}; }
  }
  if (!istSchlicht(obj)) return {};
  const clean = saeubern(obj);
  let text;
  try { text = JSON.stringify(clean); } catch { return {}; }
  return text.length > META_MAX ? {} : clean;
}

export function createOperations() {
  const arten = new Map();

  function register(kind, jobs, { path } = {}) {
    if (typeof path !== 'function') throw new Error(`createOperations: Art '${kind}' braucht path als Funktion`);
    if (arten.has(kind)) throw new Error(`createOperations: Art '${kind}' ist schon angemeldet`);
    arten.set(kind, { jobs, path });
  }

  const sichtbar = (tag, window) => (tag.scope === 'project' || (tag.scope === 'window' && window != null && tag.window === window));

  function list({ window = null } = {}) {
    const out = [];
    for (const [kind, { jobs, path }] of arten) {
      for (const job of jobs.list()) {
        const tag = job.tag;
        if (!tag || job.acked || !sichtbar(tag, window)) continue;
        const v = jobs.view(job);
        out.push({
          id: job.id, kind, scope: tag.scope, project: tag.project ?? null, device: tag.device ?? null,
          state: v.state, step: v.step, steps: v.steps, cancellable: v.cancellable,
          startedAt: job.startedAt, meta: tag.meta ?? {}, path: path(job),
        });
      }
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
  }

  function ack(kind, id, { window = null } = {}) {
    const art = arten.get(kind);
    if (!art) return false;
    const job = art.jobs.list().find((j) => j.id === id);
    if (!job?.tag || !sichtbar(job.tag, window)) return false;
    return art.jobs.ack(id) !== null;
  }

  return { register, list, ack };
}
