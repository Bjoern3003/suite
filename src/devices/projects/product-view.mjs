import fs from 'node:fs';
import path from 'node:path';
import { projectLayout } from '../../shared/repo/data-layout.mjs';

const PLAN = 'COMMIT';
const CANCEL = 'CANCEL';
const OPEN = 'OPEN';
const PLANS_MAX = 64;

const inside = (rel) => typeof rel === 'string' && !/[\\\0]|^[a-z]:/i.test(rel) && rel.split('/').every((x) => x && x !== '.' && x !== '..');
const missing = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';
const planError = (rel) => Object.assign(new Error(`EPLAN: ${rel}`), { code: 'EPLAN' });
const notFound = (file) => Object.assign(new Error(`ENOENT: no such file or directory, '${file}'`), { code: 'ENOENT' });

export function createProductView({ fsImpl = fs } = {}) {
  const plans = new Map();

  const statIf = (file) => { try { return fsImpl.statSync(file); } catch (e) { if (missing(e)) return null; throw e; } };
  const keyOf = (st) => `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;

  function parse(bytes) {
    try {
      const p = JSON.parse(bytes.toString('utf8'));
      if (Array.isArray(p?.moves) && Array.isArray(p.removes) && inside(p.op) && !p.op.includes('/') && p.moves.every((m) => inside(m?.from) && inside(m.to) && Number.isInteger(m.size)) && p.removes.every(inside)) {
        return { plan: p, moves: new Map(p.moves.map((m) => [m.to, m])), removes: new Set(p.removes) };
      }
    } catch { }
    return { broken: true };
  }

  function nothingPlaced(root) {
    try {
      const ops = fsImpl.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory());
      return ops.length === 1 && !!statIf(path.join(root, ops[0].name, OPEN));
    } catch { return false; }
  }

  function inspect(dir) {
    const root = projectLayout(dir).work.products;
    let st;
    try { st = statIf(path.join(root, PLAN)); } catch { return { mode: 'unsure', stamp: 'e' }; }
    if (!st) { plans.delete(dir); return { mode: 'plain', stamp: '-' }; }
    let item = plans.get(dir);
    const key = keyOf(st);
    if (item?.key !== key) {
      let bytes = null;
      try { bytes = fsImpl.readFileSync(path.join(root, PLAN)); } catch (e) { if (!missing(e)) return { mode: 'unsure', stamp: `e:${key}` }; }
      if (!bytes) { plans.delete(dir); return { mode: 'plain', stamp: '-' };   }
      item = { key, ...parse(bytes) };
      plans.delete(dir);
      plans.set(dir, item);
      while (plans.size > PLANS_MAX) plans.delete(plans.keys().next().value);
    }
    if (item.broken) return nothingPlaced(root) ? { mode: 'plain', stamp: `b:${key}` } : { mode: 'unsure', stamp: `b:${key}` };
    let cancelled = false;
    try { cancelled = !!statIf(path.join(root, CANCEL)) && fsImpl.readFileSync(path.join(root, CANCEL), 'utf8') === item.plan.op; } catch { }
    if (cancelled) return { mode: 'plain', stamp: `c:${key}` };
    let open = false;
    try { open = !!statIf(path.join(root, item.plan.op, OPEN)); } catch { return { mode: 'unsure', stamp: `e:${key}` }; }
    return open ? { mode: 'plain', stamp: `o:${key}` } : { mode: 'overlay', stamp: `p:${key}`, item };
  }

  function of(dir) {
    const first = inspect(dir);
    const root = projectLayout(dir).work.products;
    const relOf = (file) => {
      const rel = path.relative(dir, file);
      return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
    };
    function candidates(file) {
      if (first.mode !== 'overlay') return [file];
      const rel = relOf(file);
      if (!rel) return [file];
      const { plan, moves, removes } = first.item;
      const m = moves.get(rel);
      if (m) {
        const from = path.join(root, plan.op, m.from);
        const st = statIf(from);
        if (st && st.size !== m.size) throw planError(rel);
        return st ? [from, file] : [file];
      }
      return removes.has(rel) ? [] : [file];
    }
    function checkPlaced(file) {
      const rel = first.mode === 'overlay' ? relOf(file) : null;
      const m = rel && first.item.moves.get(rel);
      if (!m) return;
      const st = statIf(file);
      if (st?.size === m.size) return;
      const was = first.item.plan.other?.[rel];
      const kept = was === undefined ? false : was === null ? !st : !!st && st.size === was.size;
      if (!kept) throw planError(rel);
    }
    function through(file, fn) {
      for (const f of candidates(file)) {
        if (f === file) checkPlaced(file);
        try { return fn(f); } catch (e) { if (!missing(e)) throw e; }
      }
      throw notFound(file);
    }
    return {
      unsure: first.mode === 'unsure',
      key: first.mode === 'overlay' ? first.stamp : '-',
      statSync: (file) => through(file, (f) => fsImpl.statSync(f)),
      readFileSync: (file, encoding) => through(file, (f) => fsImpl.readFileSync(f, encoding)),
      stable: () => { const now = inspect(dir); return now.mode !== 'unsure' && now.stamp === first.stamp; },
    };
  }

  return { of };
}
