import fs from 'node:fs';
import { addKnownApplication } from './knxprod-schema.js';

export async function liftApplications({ plan, file, fileOf = () => file, to, exec, outFor, known, probe = false, wantFacts = () => false, onMeta = null, beforeJob = null, afterJob = null }) {
  const runs = new Map();
  const staged = plan.staged === true;
  const early = new Map();
  const cleanup = [];
  const job = async (j) => { await beforeJob?.(); const r = await exec(j); afterJob?.(); return r; };
  try {
    let baggageIndex = null;
    if (staged) {
      for (const a of plan.apps) {
        if (a.schema >= 14 || a.schema >= to) continue;
        const out = outFor('xml');
        cleanup.push(out);
        const meta = await job({ kind: 'early', file: fileOf(a), name: a.name, to, out });
        if (meta) early.set(a.name, { ...meta, out });
      }
      const apps = plan.apps.map((a) => ({ name: a.name, oldId: a.id, hash: a.hash, early: early.get(a.name) ?? null }));
      baggageIndex = await job({ kind: 'index', file, to, apps });
    }
    for (const a of plan.apps) {
      if (a.schema >= to) { runs.set(a.name, null); addKnownApplication(known, { oldId: a.id, id: a.id, hash: a.hash, fromHash: a.hash }); continue; }
      const out = probe ? undefined : outFor('xml');
      const meta = await job({ kind: 'app', file: fileOf(a), name: a.name, to, ...(out && { out }), ...(probe && { probe: true }), ...(wantFacts(a) && { facts: true }), ...(staged && { staged: true, baggageIndex, early: early.get(a.name) ?? null }) });
      onMeta?.(a, meta);
      const e = early.get(a.name);
      if (e) { fs.rmSync(e.out, { force: true }); early.delete(a.name); }
      if (!meta.changed) { runs.set(a.name, null); addKnownApplication(known, { oldId: a.id, id: a.id, hash: a.hash, fromHash: a.hash }); continue; }
      const run = { ...meta, oldId: meta.oldId ?? a.id, fromHash: meta.fromHash ?? a.hash };
      runs.set(a.name, probe ? run : { ...run, out });
      addKnownApplication(known, run);
    }
    return runs;
  } finally {
    for (const f of cleanup) fs.rmSync(f, { force: true });
  }
}

export function liftApplicationJobs(plan, to) {
  const todo = plan.apps.filter((a) => a.schema < to);
  return todo.length + (plan.staged ? 1 + todo.filter((a) => a.schema < 14).length : 0);
}
