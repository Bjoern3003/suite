import { firmwareOfProject } from '../devices-found.js';

export class HandoffError extends Error {
  constructor(code, status = 0, detail = '') { super(detail || code); this.name = 'HandoffError'; this.code = code; this.status = status; this.detail = detail; }
}

export function projectOfNode(node) {
  const p = (node?.found ?? node?.live ?? null)?.project ?? null;
  if (!p?.projectId || typeof p.id !== 'string') return null;
  const prefix = `project:${p.projectId}:`;
  if (!p.id.startsWith(prefix)) return null;
  return { projectId: p.projectId, etsId: p.id.slice(prefix.length), address: p.address ?? null, firmware: firmwareOfProject(p) };
}

export function createEditorHandoff({ fetchImpl = (...a) => globalThis.fetch(...a), headers = () => ({}), base = '../editor/' } = {}) {
  let suite = false;

  async function send(path, init) {
    let res;
    try { res = await fetchImpl(`${base}api/${path}`, { cache: 'no-store', credentials: 'same-origin', ...init }); } catch (e) { throw new HandoffError('network', 0, e?.message ?? ''); }
    let data = null;
    try { data = await res.json(); } catch { }
    return { status: res.status, ok: res.ok, data };
  }
  const fail = (r) => {
    const detail = String(r.data?.error ?? r.data?.message ?? '');
    return new HandoffError(r.status === 409 || r.status === 422 ? 'rejected' : 'error', r.status, detail);
  };

  async function toCatalog(blob, name) {
    const form = new FormData();
    form.append('file', blob, name);
    const r = await send('catalog', { method: 'POST', headers: { ...headers() }, body: form });
    const first = Array.isArray(r.data) ? r.data[0] : null;
    if (first?.ok === true && first.entry?.id) return first.entry.id;
    const known = first?.conflict?.identical === true ? first.conflict.entries?.[0]?.id : first?.superseded?.entries?.[0]?.id ?? first?.conflict?.entries?.[0]?.id;
    if (known) return known;
    throw fail({ ...r, data: first?.error ? { error: first.error } : r.data });
  }

  const lockedProject = (r) => r.status === 423 || (r.status === 409 && [r.data?.code, r.data?.error?.code, r.data?.error].includes('editLocked'));

  async function toProject(projectId, pid) {
    const r = await send(`projects/${encodeURIComponent(projectId)}/catalog`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ pid }) });
    if (r.ok) return false;
    if (lockedProject(r)) return true;
    const c = r.data?.conflict;
    if (r.status === 409 && c && (c.identical === true || (c.entries ?? []).some((e) => e?.id === pid))) return false;
    throw fail(r);
  }

  return {
    get suite() { return suite; },
    setSuite(flag) { suite = flag === true; },
    offered: (project) => suite && Boolean(project?.projectId && project?.etsId),
    async load({ blob, name, projectId }) {
      const pid = await toCatalog(blob, name);
      const projectSkipped = await toProject(projectId, pid);
      return { pid, projectSkipped };
    },
    deviceUrl: ({ projectId, etsId }) => `${base}#/prj/${encodeURIComponent(projectId)}/dev/${encodeURIComponent(etsId)}/app`,
  };
}
